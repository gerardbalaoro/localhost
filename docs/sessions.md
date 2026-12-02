# Sessions and Recovery

Each worktree has one session owner. A second start fails while that owner is active.
`localhost start` stays attached until the main command exits or the session is stopped.
Compose-only sessions stay attached until stopped.

`localhost exec` runs from your current directory with the saved session environment overlaid on
your shell. Arguments, including `--help`, are forwarded unchanged. Use an explicit shell for shell
syntax:

```sh
localhost exec sh -c 'echo "$WORKSPACE_NAME" && npm run db:migrate'
```

Application-specific variables assigned inside Portless, including `PORT`, belong to its children.
They are not available through `localhost exec`. Use `portless get` or `portless list` to inspect
URLs.

## Cleanup

Normal exit, Ctrl+C, and `localhost stop` stop managed application processes, run shutdown hooks,
and tear down managed Compose resources. The shared Portless proxy and Compose named volumes remain
available.

Recovery verifies process creation identity before signaling a process tree. Failed cleanup retains
its state, and another start waits for successful recovery. `stop`, `status`, and `exec` do not
reload project configuration. After a crash or forced termination, run `localhost stop` to finish
cleanup.

Bootstrap failures attempt shutdown. Compose failures attempt teardown if startup was armed.
Completed cleanup steps are recorded so retries do not repeat successful hooks. Shutdown hooks have
a 30-second limit; Compose teardown has a 120-second limit. A `localhost stop` invocation can report
that the owner is still shutting down; allow it to finish or retry.

Session state includes the configured `env` values and the resolved Compose configuration, which may
contain secrets. On macOS and Linux, files use owner-only permissions; on Windows, they inherit the
access rules of your user profile. State lives in `~/Library/Application Support/gblab/localhost` on
macOS, `%LOCALAPPDATA%\gblab\localhost` on Windows, and `$XDG_STATE_HOME/gblab/localhost` (default
`~/.local/state/gblab/localhost`) elsewhere. Set `LOCALHOST_STATE_DIR` to override the location.

`localhost` supports macOS, Linux, and Windows. Hooks and `run` commands go through the platform
shell: `/bin/sh` on macOS and Linux, and `cmd.exe` on Windows. Write them in a syntax that every
shell your team uses accepts. `localhost exec` runs its arguments directly, without a shell. On
Windows, it also finds `.cmd` and `.bat` commands such as `npm`.

Windows has no process groups, so recovery after a crash finds leftover processes by their parent. A
process whose parent had already exited before the crash is not found; end it in Task Manager.
