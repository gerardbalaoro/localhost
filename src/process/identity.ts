import { readFile, readdir } from "node:fs/promises";

import { z } from "zod";

import { capture } from "@/process/capture";
import { Group } from "@/process/group";
import { alive } from "@/process/signals";
import { errno } from "@/utils/error";

export const IdentitySchema = z.object({
  groupToken: z.uuid().optional(),
  pid: z.number().int().positive(),
  startToken: z.string().optional(),
});

export type Identity = z.infer<typeof IdentitySchema>;

const isLinux = process.platform === "linux";

// lstart is stable across ps calls; LC_ALL and TZ fix its format.
const PsEnv = { ...process.env, LC_ALL: "C", TZ: "UTC" };

/** Trimmed stdout, or undefined when the command fails. */
async function query(file: string, args: string[]): Promise<string | undefined> {
  try {
    const stdout = await capture(file, args, { env: PsEnv });

    return stdout.trim();
  } catch {
    return undefined;
  }
}

async function readLinuxProcess(pid: number) {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf-8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");

    if (fields[0] === "Z" || fields[0] === "X") {
      return null;
    }

    return { group: Number(fields[2]), pid, started: fields[19] };
  } catch (error) {
    if (errno(error, "ENOENT", "ESRCH")) {
      return null;
    }

    throw error;
  }
}

// .NET ticks are 100 ns intervals since 0001-01-01; the Unix epoch is this many ticks later.
const EpochTicks = 621_355_968_000_000_000n;

/** Converts a Windows start token (UTC ticks) to epoch milliseconds, rounded down. */
function windowsStartTime(token: string): number {
  return Number((BigInt(token) - EpochTicks) / 10_000n);
}

// The boot ID never changes while this process runs.
let boot: string | undefined;

async function get(pid: number): Promise<Identity> {
  if (isLinux) {
    const current = await readLinuxProcess(pid);

    if (!current) {
      return { pid };
    }

    if (boot === undefined) {
      const id = await readFile("/proc/sys/kernel/random/boot_id", "utf-8");
      boot = id.trim();
    }

    return { pid, startToken: `${boot}:${current.started}` };
  }

  // Windows exposes creation ticks; elsewhere ps reports the start time.
  const startToken =
    process.platform === "win32"
      ? await query("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`,
        ])
      : await query("ps", ["-p", String(pid), "-o", "lstart="]);

  if (startToken) {
    return { pid, startToken };
  }

  if (!alive(pid)) {
    return { pid };
  }

  throw new Error(`Cannot verify process identity for PID ${pid}`);
}

async function matches(identity: Identity): Promise<boolean> {
  if (!alive(identity.pid)) {
    return false;
  }

  if (!identity.startToken) {
    throw new Error(
      `Cannot verify process identity for PID ${identity.pid}; refusing to signal a PID-only record`
    );
  }

  const current = await get(identity.pid);

  return current.startToken === identity.startToken;
}

/** Live (non-zombie) members of a POSIX process group. */
async function members(group: number): Promise<number[]> {
  if (isLinux) {
    const listing = await readdir("/proc");
    const entries = listing.filter((entry) => /^\d+$/u.test(entry));

    const processes = await Promise.all(
      entries.map(async (entry) => await readLinuxProcess(Number(entry)))
    );

    return processes.flatMap((entry) => (entry?.group === group ? [entry.pid] : []));
  }

  const stdout = await query("ps", ["-axo", "pid=,pgid=,stat="]);

  if (stdout === undefined) {
    throw new Error(`Cannot list members of process group ${group}`);
  }

  return stdout.split("\n").flatMap((line) => {
    const [pid, pgid, state] = line.trim().split(/\s+/u);

    return Number(pgid) === group && !state?.startsWith("Z") ? [Number(pid)] : [];
  });
}

async function hasGroupToken(pid: number, token: string): Promise<boolean> {
  const expected = `LOCALHOST_PROCESS_TOKEN=${token}`;

  if (isLinux) {
    // Exited or inaccessible members cannot prove ownership.
    const env = await readFile(`/proc/${pid}/environ`, "utf-8").catch(() => "");

    return env.split("\0").includes(expected);
  }

  const command = await query("ps", ["-Eww", "-p", String(pid), "-o", "command="]);

  return command?.split(/\s+/u).includes(expected) ?? false;
}

async function stop(identity: Identity): Promise<void> {
  const current = await get(identity.pid);
  const isComparable = Boolean(current.startToken && identity.startToken);

  if (isComparable && current.startToken !== identity.startToken) {
    // The original group leader has been replaced; never signal the replacement.
    return;
  }

  if (process.platform === "win32") {
    if (!identity.startToken) {
      if (!current.startToken) {
        return;
      }

      throw new Error(`Cannot verify process identity for PID ${identity.pid}`);
    }

    // The root may have exited; its creation time bounds the orphaned descendants to reap.
    if (
      !(await Group.terminate({ pid: identity.pid, since: windowsStartTime(identity.startToken) }))
    ) {
      throw new Error(`Could not terminate process tree ${identity.pid}`);
    }

    return;
  }

  const found = await members(identity.pid);

  if (!found.length) {
    return;
  }

  // Without a live leader to compare, a member must carry the session's group token.
  if (!isComparable) {
    const token = identity.groupToken;

    const evidence = token
      ? await Promise.all(found.map(async (pid) => await hasGroupToken(pid, token)))
      : [];

    if (!evidence.includes(true)) {
      throw new Error(
        `Cannot verify ownership of process group ${identity.pid}; retaining recovery state`
      );
    }
  }

  // Signal-0 polling counts unreaped zombies; confirm with a live-member scan before failing.
  if (await Group.terminate({ pid: identity.pid })) {
    return;
  }

  const remaining = await members(identity.pid);

  if (remaining.length) {
    throw new Error(`Process group ${identity.pid} has not exited; retaining recovery state`);
  }
}

export const Identity = { get, matches, stop };
