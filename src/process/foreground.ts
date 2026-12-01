import type { ExecutionOptions, Executor } from "@/process/run";
import type { UI } from "@/ui/index";

export interface Foreground extends ExecutionOptions {
  ui: UI;
  execute: Executor;
  /** Lines of live output kept on screen. */
  lines?: number;
}

/** Runs a command while streaming its output to the UI. Resolves to the exit code. */
export async function foreground(command: string | string[], options: Foreground): Promise<number> {
  const { ui, execute, lines = 8, ...execution } = options;
  const output = ui.output(Array.isArray(command) ? command.join(" ") : command, lines);

  try {
    const result = await execute(command, {
      ...execution,
      onOutput: (chunk) => {
        output.write(chunk);
      },
    });

    output.finish(result.code);

    return result.code;
  } catch (error) {
    output.finish(1);
    throw error;
  }
}
