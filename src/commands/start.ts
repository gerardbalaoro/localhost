import { defineCommand } from "@crustjs/core";

async function start(cwd = process.cwd()): Promise<number> {
  const { watch } = await import("@/process/signals");
  const { launch } = await import("@/session/launch");
  const { UI } = await import("@/ui/index");
  using signals = watch();

  try {
    const session = await launch(cwd, {}, UI, signals.signal);
    UI.info("Session running. Press Ctrl+C to stop and clean up.");
    const result = await session.exited;

    return signals.getExitCode() || result.code;
  } catch (error) {
    if (!signals.signal.aborted) {
      UI.error(error instanceof Error ? error.message : String(error));
    }

    return signals.getExitCode() || 1;
  }
}

export default defineCommand(
  "start",
  { description: "Start development in this workspace" },
  (command) =>
    command.action(async () => {
      process.exitCode = await start();
    })
);
