# localhost

Run several branches of the same project at the same time. `localhost` gives each Git worktree its
own URLs and its own Docker containers, and removes them when you stop.

## Install

Requires Node.js 24+, Git 2.31+, and Portless 0.18.1+. Docker with Compose is needed only if your
project uses containers. Runs on macOS, Linux, and Windows.

```sh
npm install --global @gblab/localhost portless
```

To run it without installing, use the scoped name: `npx @gblab/localhost start`. Plain
`npx localhost` runs an unrelated package.

`localhost` uses [Portless](https://portless.sh) to give your apps named URLs. Follow its setup
instructions to trust its HTTPS certificate.

## Get Started

1. Give your project a name in `package.json`:

   ```json
   {
     "scripts": { "dev": "vite" },
     "localhost": { "name": "myapp" }
   }
   ```

2. Run `localhost start` in the project. It runs your `dev` script.
3. Open the URL that `localhost start` prints.
4. Press Ctrl+C to stop.

Do the same in another worktree of the project. It gets a different URL, so both run at once.

## Docker Compose

To start your Compose services with the session, add `compose`:

```json
{ "localhost": { "name": "myapp", "compose": {} } }
```

This runs only the containers. To also run your `dev` script, add `"run": "portless"`:

```json
{ "localhost": { "name": "myapp", "compose": {}, "run": "portless" } }
```

## Commands

| Command                       | Description                                                      |
| ----------------------------- | ---------------------------------------------------------------- |
| `localhost start`             | Start the session for this worktree.                             |
| `localhost stop`              | Stop the session. After a crash, this also finishes the cleanup. |
| `localhost status`            | Show whether a session is running.                               |
| `localhost exec <command...>` | Run a command with the session's environment variables.          |
| `localhost skills`            | Install the `localhost` skill for your coding agents.            |

## Documentation

- [Configuration](docs/configuration.md)
- [Docker Compose](docs/docker-compose.md)
- [Sessions and Recovery](docs/sessions.md)
- [TypeScript API](docs/api.md)

[Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
