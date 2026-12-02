# Contributing

To build from source, use Node.js 24.11+ or 26+ and the pnpm version in `package.json`. Clone
[the repository](https://github.com/gerardbalaoro/localhost), then run:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
```

Use `pnpm dev --help` to run the CLI from source. To try the build in another project, run
`node /absolute/path/to/localhost/dist/cli.js` from that project's Git worktree.

## Tests

After a build, run the compiled CLI checks:

```sh
LOCALHOST_TEST_CLI=dist/cli.js pnpm test tests/cli.test.ts
```

The live integration test requires Docker and Portless 0.18.1+ on `PATH`:

```sh
LOCALHOST_TEST_LIVE=1 pnpm test tests/compose-live.test.ts
```

It starts isolated worktree projects and a private, unprivileged HTTP proxy. It checks host and
container routing, then stops the test projects and proxy. It may pull `nginx:alpine`.

## Publishing a Release

1. Update `version` in `package.json`.
2. Run `pnpm check` and `pnpm test`.
3. Inspect package contents with `npm pack --dry-run`. The `prepack` hook builds the distribution.
4. Create an archive with `npm pack --pack-destination /tmp`.
5. In a temporary consumer project, install it with
   `npm install /tmp/gblab-localhost-<version>.tgz`.
6. Check `npx localhost --help`, `npx localhost --version`, and an ESM import from
   `@gblab/localhost`.
7. Authenticate to npm with an account that can publish to `@gblab`.
8. Run `npm publish`. The package publishes with public access.
9. Tag the published version and add
   [release notes](https://github.com/gerardbalaoro/localhost/releases).
