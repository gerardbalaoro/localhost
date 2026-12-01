# Configuration

Configuration loads from the Git worktree root: `package.json`'s `localhost` field, then
`localhost.config.*`, then programmatic overrides. Values are validated before startup.

```json
{
  "localhost": {
    "name": "myapp",
    "compose": {
      "files": ["compose.yaml", "compose.dev.yaml"],
      "profiles": ["development"]
    },
    "env": { "LOG_LEVEL": "debug" },
    "run": "portless",
    "hooks": { "bootstrap": "./prepare.sh", "shutdown": "./cleanup.sh" }
  }
}
```

`name` is required: a lowercase DNS label starting with a letter, up to 34 characters. Linked
worktrees append a hash of their absolute path. Moving a worktree changes its identity.

`compose` is optional. An empty object enables standard Compose file discovery. `files` and
`profiles` preserve their declared order. File paths are relative to the worktree root.

Without `compose`, an omitted `run` starts `portless`. With `compose`, an omitted `run` creates a
Compose-only session. An explicit `run` is a shell command; use `portless` or
`portless run <command>` when it starts HTTP applications. Commands run from the worktree root.

`env` values are literal strings. They override inherited values for startup, hooks, and session
commands. Portless supplies application-specific variables such as `PORT` to its own child
processes; those variables are not added to the session environment.

Generated variables cannot be overridden:

- `WORKSPACE_NAME`: the worktree's development name.
- `PORTLESS_PREFIX`: the same name, used by Portless for host-app names.
- `COMPOSE_PROJECT_NAME`: `containers-<name>-<checkout-hash>`, also used for managed Compose.

Leave Portless worktree hostname templates unset to use this naming convention. Portless settings
such as TLS, TLDs, and proxy ports remain configurable through `PORTLESS_*` variables.

Bootstrap runs before Compose startup. Shutdown runs after managed application processes stop,
before Compose teardown. Hooks should tolerate retries. Use hooks for project preparation and
cleanup; let the `compose` setting own container startup and teardown.

Environment and hook maps merge by key. Other fields, including Compose configuration, replace the
previous value. Unknown fields are rejected.
