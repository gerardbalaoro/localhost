import type { ChildProcess } from "node:child_process";
import path from "node:path";

import { capture } from "@/process/capture";
import { alive } from "@/process/signals";
import { errno } from "@/utils/error";
import { poll } from "@/utils/poll";

// POSIX children lead their own process group, so signals reach every descendant even after the
// leader exits. Windows has no groups: `taskkill /T` walks the tree, which only works while its
// root is still running.
const isWindows = process.platform === "win32";

export const detached = !isWindows;

const Grace = 2000;

function taskkill(): string {
  const root = process.env.SystemRoot ?? process.env.windir;

  return root ? path.join(root, "System32", "taskkill.exe") : "taskkill";
}

/** Signals a process tree. Returns false when nothing was left to signal. */
function signal(pid: number, sig: NodeJS.Signals, child?: ChildProcess): boolean {
  if (isWindows) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      return false;
    }

    // `/F` ends the tree regardless of signal. If taskkill fails, at least end the root.
    void capture(taskkill(), ["/pid", String(pid), "/T", "/F"]).catch(() => child?.kill(sig));

    return true;
  }

  try {
    return process.kill(-pid, sig);
  } catch (error) {
    if (errno(error, "ESRCH")) {
      return false;
    }

    // The group may not be signalable; fall back to the direct child.
    return child?.kill(sig) ?? false;
  }
}

/** Whether any member of the tree rooted at `pid` is still running (or not yet reaped). */
function exists(pid: number): boolean {
  if (isWindows) {
    return alive(pid);
  }

  try {
    return process.kill(-pid, 0);
  } catch (error) {
    return errno(error, "EPERM");
  }
}

/** SIGTERM the tree, then SIGKILL after a grace period. Resolves to whether it is gone. */
async function terminate(pid: number, child?: ChildProcess): Promise<boolean> {
  const gone = () => !exists(pid);

  if (!signal(pid, "SIGTERM", child)) {
    return true;
  }

  if (await poll(gone, { every: 25, timeout: Grace })) {
    return true;
  }

  signal(pid, "SIGKILL", child);

  return await poll(gone, { every: 25, timeout: Grace });
}

export const Group = { detached, exists, signal, terminate };
