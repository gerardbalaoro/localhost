import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { execa } from "execa";
import { afterEach } from "vitest";

export type FixtureValue =
  | string
  | number
  | boolean
  | null
  | FixtureValue[]
  | { [key: string]: FixtureValue | undefined };

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporary.splice(0).map(async (dir) => {
      // Windows keeps a directory busy until processes using it have fully exited.
      await rm(dir, { force: true, maxRetries: 20, recursive: true, retryDelay: 250 });
    })
  );
});

export async function createTempDir(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "localhost-test-"));
  temporary.push(directory);

  return directory;
}

export async function createGitRepo(): Promise<string> {
  const root = await createTempDir();
  await execa("git", ["init", "-q", root]);
  await execa("git", [
    "-C",
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.test",
    "commit",
    "--allow-empty",
    "-qm",
    "initial",
  ]);

  return root;
}

export async function writeConfig(root: string, config: FixtureValue): Promise<void> {
  await writeFile(path.join(root, "package.json"), JSON.stringify({ localhost: config }));
}

/**
 * Writes a Node.js script that runs as the command `name` from `bin`. Windows cannot execute
 * shebang scripts, so it gets a `.cmd` shim like the ones npm installs.
 */
export async function writeExecutable(bin: string, name: string, script: string): Promise<void> {
  if (process.platform !== "win32") {
    await writeFile(path.join(bin, name), `#!${process.execPath}\n${script}`, { mode: 0o755 });

    return;
  }

  await writeFile(path.join(bin, `${name}.js`), script);
  await writeFile(path.join(bin, `${name}.cmd`), `@"${process.execPath}" "%~dp0${name}.js" %*\r\n`);
}

/** An environment with `bin` first on the search path. Windows spells the variable `Path`. */
export function prependPath(env: NodeJS.ProcessEnv, bin: string): NodeJS.ProcessEnv {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";

  return { ...env, [key]: `${bin}${path.delimiter}${env[key] ?? ""}` };
}
