import { writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { ComposeSchema } from "@/config/schema";
import type { Config } from "@/config/types";
import { Portless } from "@/portless";
import type { Route } from "@/portless";
import { run } from "@/process/run";
import type { ExecutionOptions, Executor } from "@/process/run";
import { composeProject } from "@/workspace/name";
import type { Workspace } from "@/workspace/resolve";

export const ComposeStateSchema = ComposeSchema.extend({
  project: z.string().regex(/^[a-z0-9-]+$/u),
  snapshot: z.string().optional(),
});

export type ComposeState = z.infer<typeof ComposeStateSchema>;

function prepare(
  config: NonNullable<Config["compose"]>,
  workspace: Pick<Workspace, "name" | "root">
): ComposeState {
  return {
    ...config,
    files: config.files.map((file) => path.resolve(workspace.root, file)),
    project: composeProject(workspace.name, workspace.root),
  };
}

function globals(state: ComposeState, files = state.files): string[] {
  return [
    "compose",
    "-p",
    state.project,
    ...files.flatMap((file) => ["-f", file]),
    ...state.profiles.flatMap((profile) => ["--profile", profile]),
  ];
}

function args(state: ComposeState, action: "up" | "down"): string[] {
  const files = action === "down" && state.snapshot !== undefined ? [state.snapshot] : state.files;

  return [
    ...globals(state, files),
    action,
    ...(action === "up" ? ["-d", "--wait", "--wait-timeout", "120"] : []),
  ];
}

async function snapshot(
  state: ComposeState,
  file: string,
  options: ExecutionOptions,
  execute: Executor
): Promise<ComposeState> {
  const result = await execute(["docker", ...globals(state), "config", "--format", "json"], {
    ...options,
    shouldCapture: true,
  });

  if (result.code) {
    throw new Error(`Compose configuration failed: ${result.stderr}`);
  }

  const model = z
    .object({ services: z.record(z.string(), z.unknown()) })
    .loose()
    .parse(JSON.parse(result.stdout));

  await writeFile(file, JSON.stringify(model), { mode: 0o600 });

  return { ...state, snapshot: file };
}

async function routes(
  state: ComposeState,
  options: ExecutionOptions,
  execute: Executor = run
): Promise<Route[]> {
  const registered = await Portless.list(options, execute);

  // Portless registers Compose routes without a host process, under the project's hostname label.
  return registered.filter(
    (route) => route.pid === 0 && route.hostname.includes(`.${state.project}.`)
  );
}

async function finish(
  state: ComposeState,
  options: ExecutionOptions,
  execute: Executor
): Promise<void> {
  const containers = await execute(
    ["docker", "compose", "-p", state.project, "ps", "--all", "--format", "json"],
    { ...options, shouldCapture: true }
  );

  if (containers.code) {
    throw new Error(`Cannot verify Compose teardown: ${containers.stderr}`);
  }

  const output = containers.stdout.trim();

  const container = z.object({ ID: z.string() });

  const rows = output.startsWith("[")
    ? z.array(container).parse(JSON.parse(output))
    : output
        .split("\n")
        .filter(Boolean)
        .map((line) => container.parse(JSON.parse(line)));

  if (rows.length) {
    throw new Error(
      "Compose containers remain after shutdown; cleanup can be retried with localhost stop"
    );
  }

  const remaining = await routes(state, options, execute);

  if (remaining.length) {
    throw new Error(
      "Compose routes remain after shutdown; cleanup can be retried with localhost stop"
    );
  }
}

export const Compose = { args, finish, prepare, routes, snapshot };
