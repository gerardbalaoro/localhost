# TypeScript API

The ESM API and CLI share the same session lifecycle. Use `new Localhost(cwd?)` for an independent
builder, or the default `localhost` instance for the working directory at import time.

```ts
import { Localhost } from "@gblab/localhost";

const project = new Localhost("/projects/myapp")
  .name("myapp")
  .compose({ files: ["compose.dev.yaml"] })
  .env({ LOG_LEVEL: "debug" });

const session = await project.start();
try {
  const result = await session.exec(["docker", "compose", "ps"]);
  console.log(result.stdout);
} finally {
  await session.stop();
}
```

`name()`, `compose()`, `env()`, `hooks()`, and `extend()` configure future sessions and return the
builder. Configuration loads from the worktree root before these overrides apply. Environment values
are literal strings.

`start(command?)` returns a handle after startup. Passing a command overrides `run` for that
invocation. Without Compose, the default command is `portless`; with Compose, omission starts a
Compose-only session. Host process launch does not guarantee application readiness. Compose startup
uses its health checks when configured.

The handle exposes `workspace`, the configured and generated variables in `env`, `exec(argv)`,
`stop()`, and `exited`. `exec` captures stdout and stderr with a combined 1 MiB limit and returns
`{ code, stdout, stderr }`. Nonzero command exits are results; execution failures reject. Commands
run from the worktree root.

`stop()` is idempotent and returns the same promise as `exited`. That promise settles after cleanup;
cleanup failures reject it. Concurrent `session.exec()` commands are tracked and stopped before
teardown.

`run()` waits for exit and cleanup. With a callback, it stops the session when the callback
completes:

```ts
const result = await project.run(async (session) => {
  return await session.exec(["npm", "test"]);
});
```

An optional command can precede the callback. Callback errors are preserved; combined callback and
cleanup failures produce an `AggregateError`.

Programmatic sessions use a child owner process. `localhost stop` can stop the session without
terminating the embedding application. Parent disconnection attempts cleanup; forced termination may
require recovery. Programmatic application and hook output is quiet; `session.exec()` returns
captured output.

Rejections carry an error `name` that survives the owner process boundary:

- `SessionRunningError`: the worktree already has a running or starting session.
- `SessionMissingError`: no running session exists.
- `ConfigError`: the configuration is invalid.
- `CleanupError`: an `AggregateError` whose `errors` lists each failed cleanup step. The session
  keeps its recovery state; run `localhost stop` to retry.

Public exports are `Localhost`, `localhost`, and the types `Config`, `Extension`, `Running`,
`Result`, and `ProcessResult`.
