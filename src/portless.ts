import { z } from "zod";

import { run } from "@/process/run";
import type { ExecutionOptions, Executor } from "@/process/run";

const MinimumVersion = [0, 18, 1] as const;

const CheckTimeout = 15_000;

const RoutesSchema = z.object({
  routes: z.array(
    z.object({ hostname: z.string(), pid: z.number().int(), port: z.number().int(), url: z.url() })
  ),
});

export type Route = z.infer<typeof RoutesSchema>["routes"][number];

function isSupported(version: number[]): boolean {
  // The first differing component decides the comparison.
  const difference = version
    .map((part, index) => part - (MinimumVersion[index] ?? 0))
    .find(Boolean);

  return (difference ?? 0) >= 0;
}

async function check(options: ExecutionOptions, execute: Executor = run): Promise<void> {
  const result = await execute(["portless", "--version"], {
    ...options,
    shouldCapture: true,
    signal: AbortSignal.any([
      options.signal ?? new AbortController().signal,
      AbortSignal.timeout(CheckTimeout),
    ]),
  });

  const version = /(?:^|\s)v?(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)/u.exec(
    result.stdout.trim()
  )?.groups;

  if (
    result.code ||
    !version ||
    !isSupported([version.major, version.minor, version.patch].map(Number))
  ) {
    throw new Error(
      `Install Portless ${MinimumVersion.join(".")} or newer before starting this session`
    );
  }

  if (["0", "false", "skip"].includes(options.env.PORTLESS ?? "")) {
    throw new Error("PORTLESS must be enabled for managed sessions");
  }
}

async function list(options: ExecutionOptions, execute: Executor = run): Promise<Route[]> {
  const result = await execute(["portless", "list", "--json"], { ...options, shouldCapture: true });

  if (result.code) {
    throw new Error(`Cannot inspect Portless routes: ${result.stderr}`);
  }

  return RoutesSchema.parse(JSON.parse(result.stdout)).routes;
}

export const Portless = { check, list };
