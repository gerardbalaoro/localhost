/* oxlint-disable typescript/promise-function-async -- Stop returns the stable completion promise without wrapping it. */
import { load } from "@/config/load";
import type { Extension } from "@/config/types";
import { inherit } from "@/process/env";
import type { ProcessResult } from "@/process/run";
import { Control } from "@/session/control";
import { Execution } from "@/session/execution";
import { Journal, cleanupFailure } from "@/session/lifecycle";
import { acquire, running } from "@/session/lock";
import { setup } from "@/session/setup";
import { Store } from "@/session/store";
import type { UI } from "@/ui/index";
import { toError } from "@/utils/error";
import { Workspaces } from "@/workspace/resolve";
import type { Workspace } from "@/workspace/resolve";

export interface Result {
  code: number;
}

export interface Running {
  readonly workspace: Workspace;
  readonly env: Record<string, string>;
  readonly exited: Promise<Result>;
  exec: (command: string[]) => Promise<ProcessResult>;
  stop: () => Promise<Result>;
}

async function untilStopped(signal: AbortSignal): Promise<number> {
  if (signal.aborted) {
    return 0;
  }

  // Detached containers do not keep Node alive; retain the session owner until cancellation.
  const keepAlive = setInterval(() => {
    // Intentionally empty: the timer only holds the event loop open.
  }, 60_000);

  const stopped = Promise.withResolvers<number>();
  signal.addEventListener(
    "abort",
    () => {
      stopped.resolve(0);
    },
    { once: true }
  );

  try {
    return await stopped.promise;
  } finally {
    clearInterval(keepAlive);
  }
}

/** Runs cleanup after a failure, keeping both errors if cleanup fails too. */
async function unwind(cleanup: AsyncDisposableStack, primary: Error): Promise<never> {
  try {
    await cleanup.disposeAsync();
  } catch (error) {
    throw new AggregateError([primary, error], "Session failed and cleanup failed", {
      cause: error,
    });
  }

  throw primary;
}

/** Cleans up a session left behind by an owner that exited without finishing. */
async function recover(store: Store, ui: UI): Promise<void> {
  const existing = await store.read();

  if (!existing) {
    return;
  }

  if (await Store.alive(existing)) {
    throw running(existing.workspace, existing.pid);
  }

  ui.info("Cleaning up the previous session");
  const failure = await new Journal(existing, store).cleanup(ui);

  if (failure) {
    throw cleanupFailure(
      failure.errors.map(toError),
      `Stale session cleanup failed: ${failure.message}`
    );
  }
}

/**
 * Starts this worktree's session in the current process, which becomes its owner. Cleanup steps
 * are stacked as each resource is acquired, so a failure at any point unwinds exactly what exists.
 */
export async function launch(
  cwd: string,
  extension: Extension,
  ui: UI,
  signal?: AbortSignal
): Promise<Running> {
  const git = await Workspaces.git(cwd);
  const store = new Store(git);
  const config = await load(git.root, extension);
  const workspace = Workspaces.name(config.name, git);
  const cleanup = new AsyncDisposableStack();

  try {
    cleanup.defer(await acquire(store));
    signal?.throwIfAborted();
    await recover(store, ui);

    const journal = await Journal.create(workspace, store);
    cleanup.defer(Control.listen(store, journal.id));
    cleanup.defer(async () => {
      const failure = await journal.cleanup(ui);

      if (failure) {
        throw failure;
      }
    });

    const processes = new Execution(journal, signal);
    cleanup.defer(async () => {
      await processes.stop();
    });

    const { env, main } = await setup(config, workspace, {
      journal,
      processes,
      snapshot: store.snapshotFile,
      ui,
    });

    const options = { cwd: workspace.root, env: { ...inherit(), ...env } };

    const application =
      main === undefined
        ? { exited: untilStopped(processes.signal) }
        : await processes.start(main, options, ui);

    await journal.activate(processes.signal);

    // From here the session owns cleanup; it runs once the application exits or is stopped.
    const owned = cleanup.move();

    const exited = (async (): Promise<Result> => {
      try {
        const code = await application.exited;
        await owned.disposeAsync();

        return { code };
      } catch (error) {
        return await unwind(owned, toError(error));
      }
    })();

    // A session may fail before its caller starts observing completion.
    void exited.catch(() => {
      // The original promise remains rejected for the caller to observe.
    });

    return {
      env: { ...env },
      exec: async (command) => await processes.capture(command, options),
      exited,
      stop: () => {
        void processes.stop();

        return exited;
      },
      workspace,
    };
  } catch (error) {
    return await unwind(cleanup, toError(error));
  }
}
