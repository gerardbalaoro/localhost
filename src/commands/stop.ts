import { defineCommand } from "@crustjs/core";

async function stop(cwd = process.cwd()): Promise<number> {
  const { Journal } = await import("@/session/lifecycle");
  const { acquire } = await import("@/session/lock");
  const { Store } = await import("@/session/store");
  const { UI } = await import("@/ui/index");
  const { errno } = await import("@/utils/error");
  const { poll } = await import("@/utils/poll");
  const store = await Store.open(cwd);
  const session = await store.read();

  if (!session) {
    UI.info(`No active session for "${store.workspace.root}".`);

    return 0;
  }

  const isCurrent = async () => {
    const current = await store.read();

    return current?.id === session.id;
  };

  if (await Store.alive(session)) {
    try {
      process.kill(session.pid, "SIGTERM");
    } catch (error) {
      if (!errno(error, "ESRCH")) {
        throw error;
      }
    }

    // The owner cleans up after itself; wait until it exits or removes its session.
    const isDone = await poll(async () => !(await Store.alive(session)) || !(await isCurrent()), {
      every: 100,
      timeout: 45_000,
    });

    if (!isDone) {
      throw new Error(`Session ${session.pid} is still shutting down; inspect its terminal`);
    }

    if (!(await isCurrent())) {
      UI.info("Session stopped. Cleanup complete.");

      return 0;
    }
  }

  // The owner exited without finishing cleanup; take over under the lock.
  const release = await acquire(store);

  try {
    const current = await store.read();

    if (current?.id === session.id) {
      if (await Store.alive(current)) {
        throw new Error("The session is still running. Run `localhost status` for details.");
      }

      if (await new Journal(current, store).cleanup(UI)) {
        return 1;
      }
    }
  } finally {
    await release();
  }

  UI.info("Session stopped. Cleanup complete.");

  return 0;
}

export default defineCommand(
  "stop",
  { description: "Stop the session and clean up this workspace" },
  (command) =>
    command.action(async () => {
      process.exitCode = await stop();
    })
);
