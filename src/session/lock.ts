import lockfile from "proper-lockfile";

import type { Store } from "@/session/store";
import { errno } from "@/utils/error";

export function running(workspace: string, pid?: number): Error {
  const error = new Error(
    `Workspace "${workspace}" is already running or starting.${pid === undefined ? "" : `\nPID: ${pid}`}\nRun \`localhost status\` for details.`
  );

  error.name = "SessionRunningError";

  return error;
}

/** Takes the worktree lock. Resolves to its release function. */
export async function acquire(store: Store): Promise<() => Promise<void>> {
  await store.prepare();
  const active = await store.active();

  if (active) {
    throw running(active.workspace, active.pid);
  }

  try {
    return await lockfile.lock(store.lockTarget, {
      realpath: false,
      retries: { factor: 1, maxTimeout: 1000, minTimeout: 1000, retries: 7 },
      stale: 5000,
      update: 1000,
    });
  } catch (error) {
    if (!errno(error, "ELOCKED")) {
      throw error;
    }

    const session = await store.read();
    throw running(session?.workspace ?? store.workspace.root, session?.pid);
  }
}
