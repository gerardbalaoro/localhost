import { describe, expect, it } from "vitest";

import { Compose } from "@/compose";
import { ConfigSchema } from "@/config/schema";
import type { Executor } from "@/process/run";

const state = { files: ["/tmp/a b.yml"], profiles: ["web"], project: "containers-app-1a2b3c4d" };

const options = { cwd: "/projects/app", env: {} };

function route(hostname: string, pid: number) {
  return { hostname, pid, port: 4500, url: `http://${hostname}` };
}

function teardown(containers: string, routes: object[] = []): Executor {
  return async (command) =>
    await Promise.resolve({
      code: 0,
      stderr: "",
      stdout:
        Array.isArray(command) && command.includes("ps") ? containers : JSON.stringify({ routes }),
    });
}

describe("managed Compose", () => {
  it("allows Compose-only sessions", () => {
    expect(ConfigSchema.parse({ compose: {}, name: "app" }).run).toBeUndefined();
  });

  it("keeps file and profile arguments intact and pins the project for every command", () => {
    const compose = { files: ["/tmp/a b.yml"], profiles: ["web"], project: "containers-app" };
    expect(Compose.args(compose, "up")).toStrictEqual([
      "compose",
      "-p",
      "containers-app",
      "-f",
      "/tmp/a b.yml",
      "--profile",
      "web",
      "up",
      "-d",
      "--wait",
      "--wait-timeout",
      "120",
    ]);
    expect(Compose.args(compose, "down")).toStrictEqual([
      "compose",
      "-p",
      "containers-app",
      "-f",
      "/tmp/a b.yml",
      "--profile",
      "web",
      "down",
    ]);
  });

  it("tears down from the saved snapshot instead of the current files", () => {
    expect(Compose.args({ ...state, snapshot: "/state/compose.json" }, "down")).toStrictEqual([
      "compose",
      "-p",
      "containers-app-1a2b3c4d",
      "-f",
      "/state/compose.json",
      "--profile",
      "web",
      "down",
    ]);
  });

  it.each(["", "[]"])("finishes when no containers remain: %j", async (containers) => {
    await expect(Compose.finish(state, options, teardown(containers))).resolves.toBeUndefined();
  });

  it.each(['[{"ID":"abc"}]', '{"ID":"abc"}\n{"ID":"def"}\n'])(
    "reports remaining containers in array and line output: %j",
    async (containers) => {
      await expect(Compose.finish(state, options, teardown(containers))).rejects.toThrow(
        "Compose containers remain"
      );
    }
  );

  it("reports remaining routes for this project only", async () => {
    await expect(
      Compose.finish(
        state,
        options,
        teardown("[]", [
          route("web.containers-other-9f8e7d6c.localhost", 0),
          route("api.containers-app-1a2b3c4d.localhost", 1234),
        ])
      )
    ).resolves.toBeUndefined();
    await expect(
      Compose.finish(
        state,
        options,
        teardown("[]", [route("web.containers-app-1a2b3c4d.localhost", 0)])
      )
    ).rejects.toThrow("Compose routes remain");
  });
});
