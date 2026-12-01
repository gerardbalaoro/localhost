import { defineCommand } from "@crustjs/core";

async function status(cwd = process.cwd()): Promise<number> {
  const { Store } = await import("@/session/store");
  const { UI } = await import("@/ui/index");
  const store = await Store.open(cwd);
  const session = await store.read();
  UI.start(session?.workspace ?? store.workspace.root);

  if (!session || !(await Store.alive(session))) {
    UI.info(
      session
        ? "Session stopped with unfinished cleanup. Run `localhost stop` to clean up."
        : "No active session. Run `localhost start` to begin."
    );

    return 0;
  }

  UI.info(`Status   ${session.status}\nPID      ${session.pid}`);

  if (session.compose) {
    UI.info(`Compose  ${session.compose.project}`);
  }

  UI.info("Use portless list to inspect application URLs.");

  return 0;
}

export default defineCommand(
  "status",
  { description: "Show session status and the Compose project" },
  (command) =>
    command.action(async () => {
      process.exitCode = await status();
    })
);
