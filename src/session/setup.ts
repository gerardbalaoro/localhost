import { Compose } from "@/compose";
import type { Config } from "@/config/types";
import { Portless } from "@/portless";
import { inherit } from "@/process/env";
import { foreground } from "@/process/foreground";
import type { Execution } from "@/session/execution";
import type { Journal } from "@/session/lifecycle";
import type { UI } from "@/ui/index";
import { variables } from "@/workspace/env";
import type { Workspace } from "@/workspace/resolve";

export interface Runtime {
  journal: Journal;
  processes: Execution;
  snapshot: string;
  ui: UI;
}

export interface Setup {
  /** Configured and generated values; processes receive them over the owner's environment. */
  env: Record<string, string>;
  main?: string;
}

/** Runs the bootstrap hook and starts Compose. Resolves to the application to run, if any. */
export async function setup(
  config: Config,
  workspace: Workspace,
  runtime: Runtime
): Promise<Setup> {
  const { journal, processes, ui } = runtime;
  const compose = config.compose ? Compose.prepare(config.compose, workspace) : undefined;
  const env = { ...config.env, ...variables(workspace) };
  const options = { cwd: workspace.root, env: { ...inherit(), ...env }, signal: processes.signal };
  const step = { ...options, execute: processes.run, ui };

  await journal.prepare(env, config.hooks.shutdown);
  ui.start(workspace.name);

  if (config.hooks.bootstrap !== undefined) {
    const code = await foreground(config.hooks.bootstrap, step);

    if (code) {
      throw new Error(`Bootstrap hook exited ${code}`);
    }
  }

  // Both checks are read-only, so run them together. Portless errors win, as they did in sequence.
  const [checked, snapshot] = await Promise.allSettled([
    compose || config.run === undefined ? Portless.check(options, processes.capture) : undefined,
    compose ? Compose.snapshot(compose, runtime.snapshot, options, processes.capture) : undefined,
  ]);

  if (checked.status === "rejected") {
    throw checked.reason;
  }

  if (snapshot.status === "rejected") {
    throw snapshot.reason;
  }

  if (compose && snapshot.value) {
    // Arm teardown before startup, so a partial `up` is still rolled back.
    await journal.prepare(env, config.hooks.shutdown, snapshot.value);
    const code = await foreground(["portless", ...Compose.args(compose, "up")], step);

    if (code) {
      throw new Error(`Compose startup exited ${code}`);
    }

    const routes = await Compose.routes(compose, options, processes.capture);

    for (const route of routes) {
      ui.info(route.url);
    }

    if (!routes.length) {
      ui.info("Compose is running without registered HTTP routes.");
    }
  }

  return { env, main: config.run ?? (compose ? undefined : "portless") };
}
