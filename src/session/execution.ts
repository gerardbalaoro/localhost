import { foreground } from "@/process/foreground";
import { run } from "@/process/run";
import type { ExecutionOptions, Executor, ProcessResult } from "@/process/run";
import type { Journal } from "@/session/lifecycle";
import type { UI } from "@/ui/index";

/** Runs a session's processes: recorded in the journal and stopped together. */
export class Execution {
  private readonly journal: Journal;
  private readonly controller = new AbortController();
  private readonly pending = new Set<Promise<ProcessResult>>();
  private isBusy = false;
  readonly signal: AbortSignal;

  constructor(journal: Journal, signal?: AbortSignal) {
    this.journal = journal;
    this.signal = signal
      ? AbortSignal.any([signal, this.controller.signal])
      : this.controller.signal;
  }

  /** Runs one step of the session (hook, Compose, application). Steps never overlap. */
  readonly run: Executor = async (command, options) => await this.execute(command, options, true);

  /** Runs a captured command alongside other work, such as a check or `exec`. */
  readonly capture: Executor = async (command, options) =>
    await this.execute(command, { ...options, shouldCapture: true }, false);

  /** Starts the long-running application. Resolves once it has spawned and been recorded. */
  async start(
    command: string,
    options: ExecutionOptions,
    ui: UI
  ): Promise<{ exited: Promise<number> }> {
    const ready = Promise.withResolvers<boolean>();

    const exited = foreground(command, {
      ...options,
      execute: async (script, settings) =>
        await this.execute(script, settings, true, () => {
          ready.resolve(true);
        }),
      lines: 12,
      ui,
    });

    // The caller observes a rejection through `exited` after startup.
    void exited.catch(() => {
      // The original promise remains rejected for the caller to observe.
    });
    await Promise.race([ready.promise, exited]);

    return { exited };
  }

  async stop(): Promise<void> {
    this.controller.abort();
    await Promise.allSettled(this.pending);
  }

  private async execute(
    command: string | string[],
    options: ExecutionOptions,
    isStep: boolean,
    onReady?: () => void
  ): Promise<ProcessResult> {
    if (this.signal.aborted) {
      throw new Error("The session has stopped");
    }

    if (isStep && this.isBusy) {
      throw new Error("A managed process is already active in this session");
    }

    if (isStep) {
      this.isBusy = true;
    }

    const task = run(command, {
      ...options,
      onSettled: this.journal.release,
      onSpawn: async (pid, token) => {
        await this.journal.record(pid, token);
        onReady?.();
      },
      signal: options.signal ? AbortSignal.any([this.signal, options.signal]) : this.signal,
    });

    this.pending.add(task);

    try {
      return await task;
    } finally {
      this.pending.delete(task);

      if (isStep) {
        this.isBusy = false;
      }
    }
  }
}
