import { defineCommand } from "@crustjs/core";

async function exec(command: string[], cwd = process.cwd()): Promise<number> {
  if (!command.length) {
    throw new Error("Usage: localhost exec <command...>");
  }

  const { inherit } = await import("@/process/env");
  const { run } = await import("@/process/run");
  const { watch } = await import("@/process/signals");
  const { Store } = await import("@/session/store");
  const store = await Store.open(cwd);
  const env = { ...inherit(), ...(await store.env()) };
  using signals = watch();

  // Preserve argument boundaries; users can explicitly invoke sh -c for shell syntax.
  const result = await run(command, { cwd, env, shouldInherit: true, signal: signals.signal });

  return result.code;
}

export default defineCommand(
  "exec",
  {
    description: "Run a command with the active session’s environment",
    sections: [
      {
        body: "A command is required. All arguments after exec, including --help, --version, and unknown flags, belong to the child command. An initial -- separator is optional. A running session is required.",
        title: "Argument forwarding",
      },
    ],
    usage: "localhost exec <command...>",
  },
  (command) =>
    command.action(async ({ rawArgs }) => {
      process.exitCode = await exec(rawArgs);
    })
);
