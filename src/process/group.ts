import type { ChildProcess } from "node:child_process";
import path from "node:path";

import { capture } from "@/process/capture";
import { alive } from "@/process/signals";
import { errno } from "@/utils/error";
import { poll } from "@/utils/poll";

// POSIX children lead their own process group, so signals reach every descendant even after the
// leader exits. Windows has no groups: `taskkill /T` walks the tree only while its root runs, so
// the descendants of an exited root are found by parent PID instead.
const isWindows = process.platform === "win32";

export const detached = !isWindows;

/** A process tree rooted at `pid`. */
export interface Root {
  pid: number;
  /**
   * Epoch milliseconds no later than the root's creation. Windows needs it to find the descendants
   * of an exited root without adopting recycled PIDs; without it they are left alone.
   */
  since?: number;
  /** The root's handle, when this process spawned it. */
  child?: ChildProcess;
}

const Grace = 2000;

// Creation times come from CIM; processes without one (System, Idle) are never tree members.
const ListProcesses = `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object { if ($_.CreationDate) { "$($_.ProcessId) $($_.ParentProcessId) $([DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds())" } }`;

function taskkill(): string {
  const root = process.env.SystemRoot ?? process.env.windir;

  return root ? path.join(root, "System32", "taskkill.exe") : "taskkill";
}

function isRunning(root: Root): boolean {
  if (root.child) {
    return root.child.exitCode === null && root.child.signalCode === null;
  }

  return alive(root.pid);
}

/**
 * Live members of a Windows process tree, found by parent PID. A member must be created after its
 * parent and after `since`, so a recycled PID never joins the tree.
 */
async function tree(root: Root): Promise<number[]> {
  const { since } = root;

  if (since === undefined) {
    return [];
  }

  const stdout = await capture("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    ListProcesses,
  ]);

  const processes = stdout
    .split(/\r?\n/u)
    .map((line) => line.trim().split(" ").map(Number))
    .flatMap(([pid, parent, created]) =>
      pid !== undefined && parent !== undefined && created !== undefined && pid !== parent
        ? [{ created, parent, pid }]
        : []
    );

  const leader = processes.find((entry) => entry.pid === root.pid && entry.created >= since);
  const visited = new Set([root.pid]);

  const descend = (pid: number, created: number): number[] =>
    processes
      .filter(
        (entry) => entry.parent === pid && entry.created >= created && !visited.has(entry.pid)
      )
      .flatMap((entry) => {
        visited.add(entry.pid);

        return [entry.pid, ...descend(entry.pid, entry.created)];
      });

  const descendants = descend(root.pid, leader?.created ?? since);

  return leader ? [leader.pid, ...descendants] : descendants;
}

/** Force-ends a Windows tree. Resolves to the PIDs that were targeted. */
async function end(root: Root): Promise<number[]> {
  const targets = isRunning(root) ? [root.pid] : await tree(root);

  if (targets.length) {
    // `/F` ends each tree regardless of signal. Already-exited targets make taskkill fail.
    await capture(taskkill(), [
      "/F",
      "/T",
      ...targets.flatMap((pid) => ["/PID", String(pid)]),
    ]).catch(() => root.child?.kill());
  }

  return targets;
}

/** Signals a process tree without waiting for it. Returns false when nothing was left to signal. */
function signal(root: Root, sig: NodeJS.Signals): boolean {
  if (isWindows) {
    void end(root).catch(() => root.child?.kill(sig));

    return true;
  }

  try {
    return process.kill(-root.pid, sig);
  } catch (error) {
    if (errno(error, "ESRCH")) {
      return false;
    }

    // The group may not be signalable; fall back to the direct child.
    return root.child?.kill(sig) ?? false;
  }
}

/** Whether any member of the POSIX group led by `pid` is still running (or not yet reaped). */
function exists(pid: number): boolean {
  try {
    return process.kill(-pid, 0);
  } catch (error) {
    return errno(error, "EPERM");
  }
}

/** SIGTERM the tree, then SIGKILL after a grace period. Resolves to whether it is gone. */
async function terminate(root: Root): Promise<boolean> {
  if (isWindows) {
    const targets = await end(root);

    return await poll(() => !targets.some((pid) => alive(pid)), { every: 25, timeout: Grace });
  }

  const gone = () => !exists(root.pid);

  if (!signal(root, "SIGTERM")) {
    return true;
  }

  if (await poll(gone, { every: 25, timeout: Grace })) {
    return true;
  }

  signal(root, "SIGKILL");

  return await poll(gone, { every: 25, timeout: Grace });
}

export const Group = { detached, isWindows, signal, terminate };
