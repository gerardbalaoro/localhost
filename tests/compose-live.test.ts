/* oxlint-disable vitest/max-expects -- The integration checks routing and isolation before and after teardown. */
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { get, IncomingMessage } from "node:http";
import path from "node:path";
import { text } from "node:stream/consumers";

import { createGitRepo, createTempDir, writeConfig } from "@tests/helpers";
import { execa } from "execa";
import getPort from "get-port";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { Store } from "@/session/store";
import { Workspaces } from "@/workspace/resolve";

describe("live Compose", () => {
  it.skipIf(process.env.LOCALHOST_TEST_LIVE !== "1")(
    "routes host apps and two Compose worktrees and tears down only the owning session",
    async () => {
      const root = await createGitRepo();
      const state = await createTempDir();
      const port = await getPort();
      const cli = path.resolve(process.env.LOCALHOST_TEST_CLI ?? "src/cli.ts");
      const args = [...(cli.endsWith(".ts") ? ["--import", import.meta.resolve("tsx")] : []), cli];

      const env = {
        ...process.env,
        LOCALHOST_STATE_DIR: state,
        PORTLESS: "1",
        PORTLESS_HTTPS: "0",
        PORTLESS_LAN: "0",
        PORTLESS_PORT: String(port),
        PORTLESS_STATE_DIR: path.join(state, "portless"),
        PORTLESS_SYNC_HOSTS: "0",
        PORTLESS_TLD: "localhost",
        TSX_TSCONFIG_PATH: path.resolve("tsconfig.json"),
      };

      await writeConfig(root, { compose: {}, name: "live", run: "portless run node server.cjs" });
      await writeFile(
        path.join(root, "server.cjs"),
        'require("node:http").createServer((req,res)=>res.end("host-app")).listen(Number(process.env.PORT),"127.0.0.1")'
      );
      await writeFile(
        path.join(root, "compose.yaml"),
        'services:\n  web:\n    image: nginx:alpine\n    ports: ["80"]\n'
      );
      await execa("git", ["add", "."], { cwd: root });
      await execa(
        "git",
        ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "fixture"],
        { cwd: root }
      );
      const linked = path.join(await createTempDir(), "feature");
      await execa("git", ["worktree", "add", "-qb", "feature", linked], { cwd: root });
      await writeConfig(linked, { compose: {}, name: "live" });

      const owners = [root, linked].map(
        async (cwd) =>
          await execa(process.execPath, [...args, "start"], { cwd, env, reject: false })
      );

      const stores = await Promise.all(
        [root, linked].map(async (cwd) => new Store(await Workspaces.git(cwd), state))
      );

      const readRoutes = async () => {
        const result = await execa("portless", ["list", "--json"], { cwd: root, env });

        return z
          .object({ routes: z.array(z.object({ hostname: z.string(), pid: z.number() })) })
          .parse(JSON.parse(result.stdout)).routes;
      };

      const fetchRoute = async (hostname: string) => {
        const request = get(`http://127.0.0.1:${port}`, {
          agent: false,
          headers: { Host: hostname },
        });

        const [response] = z
          .tuple([z.instanceof(IncomingMessage)])
          .parse(await once(request, "response"));

        return await text(response);
      };

      try {
        await expect
          .poll(
            async () => {
              const sessions = await Promise.all(stores.map(async (store) => await store.read()));

              return sessions.every((session) => session?.status === "running");
            },
            { interval: 200, timeout: 120_000 }
          )
          .toBeTruthy();
        await expect
          .poll(
            async () => {
              const routes = await readRoutes();

              return routes.length;
            },
            { timeout: 15_000 }
          )
          .toBe(3);
        const routes = await readRoutes();
        const host = routes.find((route) => route.pid !== 0);
        expect(host).toBeDefined();

        if (!host) {
          throw new Error("Missing host application route");
        }

        await expect.poll(async () => await fetchRoute(host.hostname)).toBe("host-app");
        const linkedState = await stores[1]?.read();

        const container = routes.find((route) =>
          route.hostname.includes(`.${linkedState?.compose?.project}.`)
        );

        if (!container) {
          throw new Error("Missing linked Compose route");
        }

        await expect(fetchRoute(container.hostname)).resolves.toContain("Welcome to nginx");
        await execa(process.execPath, [...args, "stop"], { cwd: root, env });
        await expect(fetchRoute(container.hostname)).resolves.toContain("Welcome to nginx");
        await expect
          .poll(async () => {
            const remaining = await readRoutes();

            return remaining.map((route) => route.hostname);
          })
          .toStrictEqual([container.hostname]);
      } finally {
        await Promise.all(
          [root, linked].map(
            async (cwd) =>
              await execa(process.execPath, [...args, "stop"], { cwd, env, reject: false })
          )
        );
        await Promise.all(owners);
        await execa("portless", ["proxy", "stop"], { cwd: root, env, reject: false });
      }
    },
    180_000
  );
});
