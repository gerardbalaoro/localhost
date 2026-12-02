import { randomUUID } from "node:crypto";

import { Compose } from "@/compose";
import { inherit } from "@/process/env";
import { foreground } from "@/process/foreground";
import { Identity } from "@/process/identity";
import { Execution } from "@/session/execution";
import { SessionSchema, SessionVersion } from "@/session/schema";
import type { Store } from "@/session/store";
import type { Session } from "@/session/types";
import type { UI } from "@/ui/index";
import { toError } from "@/utils/error";
import { variables } from "@/workspace/env";
import type { Workspace } from "@/workspace/resolve";

async function owner(): Promise<Required<Pick<Identity, "pid" | "startToken">>> {
  const identity = await Identity.get(process.pid);

  if (!identity.startToken) {
    throw new Error("Cannot establish the session owner's process identity");
  }

  return { pid: identity.pid, startToken: identity.startToken };
}

/** A failed cleanup. `errors` holds each failed step; the journal keeps them for a retry. */
export function cleanupFailure(
  errors: Error[],
  message = errors.map((error) => `Cleanup failed: ${error.message}`).join("\n")
): AggregateError {
  const failure = new AggregateError(errors, message);
  failure.name = "CleanupError";

  return failure;
}

// The workspace lock belongs to the caller; this module owns every journal transition.
export class Journal {
  private state: Session;
  private readonly store: Store;
  private writing: Promise<null> = Promise.resolve(null);

  constructor(state: Session, store: Store) {
    this.state = SessionSchema.parse(state);
    this.store = store;
  }

  get id(): string {
    return this.state.id;
  }

  static async create(workspace: Workspace, store: Store): Promise<Journal> {
    const { pid, startToken } = await owner();

    const session: Session = {
      env: variables(workspace),
      id: randomUUID(),
      ownerStartToken: startToken,
      pid,
      processes: [],
      root: workspace.root,
      startedAt: new Date().toISOString(),
      status: "starting",
      version: SessionVersion,
      workspace: workspace.name,
    };

    await store.write(session);

    return new Journal(session, store);
  }

  /** Applies one state transition. Writes are serialized so none is lost. */
  private async commit(update: (state: Session) => Session): Promise<void> {
    const previous = this.writing;
    const done = Promise.withResolvers<null>();
    this.writing = done.promise;
    await previous;

    try {
      const next = SessionSchema.parse(update(this.state));
      await this.store.write(next);
      this.state = next;
    } finally {
      done.resolve(null);
    }
  }

  async prepare(env: Record<string, string>, shutdown?: string, compose?: Session["compose"]) {
    await this.commit((state) => ({ ...state, compose, env, shutdown }));
  }

  /** Records a spawned process tree so another process can reap it after a crash. */
  readonly record = async (pid: number, groupToken: string): Promise<void> => {
    const identity = await Identity.get(pid);
    await this.commit((state) => ({
      ...state,
      processes: [...state.processes, { ...identity, groupToken }],
    }));
  };

  /** Forgets a process tree once it has been reaped. */
  readonly release = async (groupToken: string): Promise<void> => {
    await this.commit((state) => ({
      ...state,
      processes: state.processes.filter((entry) => entry.groupToken !== groupToken),
    }));
  };

  async activate(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await this.commit((state) => ({ ...state, status: "running" }));
  }

  /**
   * Stops recorded processes, runs the shutdown hook, and tears down Compose. Each step is retried
   * by a later cleanup if it fails, so the journal is only removed once everything succeeded.
   */
  async cleanup(ui: UI): Promise<AggregateError | undefined> {
    const errors: Error[] = [];

    const attempt = async (action: () => Promise<void>): Promise<boolean> => {
      try {
        await action();

        return true;
      } catch (error) {
        const cause = toError(error);
        errors.push(cause);
        ui.error(`Cleanup failed: ${cause.message}`);

        return false;
      }
    };

    const claimed = await attempt(async () => {
      const { pid, startToken } = await owner();
      await this.commit((state) => ({
        ...state,
        ownerStartToken: startToken,
        pid,
        status: "stopping",
      }));
    });

    if (!claimed) {
      return cleanupFailure(errors);
    }

    await Promise.all(
      this.state.processes.map(
        async (tracked) =>
          await attempt(async () => {
            await Identity.stop(tracked);
            await this.commit((state) => ({
              ...state,
              processes: state.processes.filter((entry) => entry.pid !== tracked.pid),
            }));
          })
      )
    );

    if (this.state.processes.length) {
      return cleanupFailure(errors);
    }

    // Saved values overlay the environment of whichever process performs cleanup.
    const options = { cwd: this.state.root, env: { ...inherit(), ...this.state.env } };
    const { shutdown, compose } = this.state;

    if (shutdown) {
      await attempt(async () => {
        // Shutdown must still run after live session execution has stopped.
        const execution = new Execution(this, AbortSignal.timeout(30_000));
        const code = await foreground(shutdown, { ...options, execute: execution.run, ui });

        if (code) {
          throw new Error(`Shutdown hook exited ${code}`);
        }

        await this.commit((state) => ({ ...state, shutdown: undefined }));
      });
    }

    if (compose) {
      await attempt(async () => {
        const execution = new Execution(this, AbortSignal.timeout(120_000));

        const code = await foreground(["portless", ...Compose.args(compose, "down")], {
          ...options,
          execute: execution.run,
          ui,
        });

        if (code) {
          throw new Error(`Compose shutdown exited ${code}`);
        }

        await Compose.finish(
          compose,
          { ...options, signal: AbortSignal.timeout(15_000) },
          execution.capture
        );
        await this.commit((state) => ({ ...state, compose: undefined }));
      });
    }

    if (!errors.length && !this.state.shutdown && !this.state.compose) {
      await attempt(async () => {
        await this.store.remove(this.state.id);
      });
    }

    return errors.length ? cleanupFailure(errors) : undefined;
  }
}
