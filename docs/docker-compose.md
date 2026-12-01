# Docker Compose

Enable managed Compose with `"compose": {}`. Use `files` and `profiles` for non-default
configurations:

```json
{
  "localhost": {
    "name": "myapp",
    "compose": { "files": ["compose.dev.yaml"], "profiles": ["web"] },
    "run": "portless"
  }
}
```

Omit `run` when all applications run in containers. The session stays active until stopped.

`localhost` runs `portless compose up -d --wait --wait-timeout 120` for an isolated project named
`containers-<workspace>-<checkout-hash>`. Portless chooses HTTP host ports and publishes service
URLs. Configure service routing through
[Portless Compose labels](https://portless.sh/commands#docker-compose). Use the printed URLs;
container URLs have a separate namespace from host applications.

Compose waits for services to be running, or healthy when they declare health checks. A project
without registered HTTP routes reports that explicitly. `localhost status` reports session
ownership, not continuous container health. Use `localhost exec docker compose ps` for current
service state.

## Database Connections

Containers connect to databases through Compose service names and container ports. Portless leaves
common database/cache ports unchanged. A fixed binding such as `5432:5432` can still conflict across
worktrees. For host access, publish an ephemeral loopback port:

```yaml
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_PASSWORD: development
    ports:
      - "127.0.0.1::5432"
```

Read the binding with `localhost exec docker compose port postgres 5432`. Host applications can
discover it in their startup script. For custom Compose files, include the matching `-f` arguments.
`localhost` does not construct connection strings or inject database credentials.

## Cleanup

Stopping the session stops host processes, runs the shutdown hook, and calls
`portless compose down`. Named volumes are retained. Failed teardown keeps its recovery record for
`localhost stop` to retry.

Before startup, `localhost` saves a resolved Compose configuration with private file permissions.
Cleanup uses that snapshot, the original project name, and the saved environment even if project
configuration changes. The snapshot is removed after successful cleanup. Do not manage the generated
project independently with another `compose up` command.
