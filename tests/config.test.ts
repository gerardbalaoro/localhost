import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { writeConfig, createTempDir } from "@tests/helpers";
import { describe, expect, it } from "vitest";

import { load } from "@/config/load";
import { ConfigSchema } from "@/config/schema";
import { composeProject, name as label } from "@/workspace/name";

const base = { name: "project", run: "echo hello" };

describe("configuration", () => {
  it("does not inherit commands from a package outside the workspace", async () => {
    const parent = await createTempDir();
    const root = path.join(parent, "child");
    await mkdir(root);
    await writeConfig(parent, { name: "parent", run: "echo wrong" });
    await expect(load(root)).rejects.toThrow("Invalid localhost configuration");
    await writeFile(path.join(root, "localhost.config.json"), JSON.stringify(base));
    await expect(load(root)).resolves.toMatchObject(base);
  });

  it("loads package.json and merges conventional config with c12 precedence", async () => {
    const root = await createTempDir();
    await writeConfig(root, { ...base, env: { ONE: "one", TWO: "old" } });
    await writeFile(
      path.join(root, "localhost.config.ts"),
      'export default { env: { TWO: "two" } }'
    );
    const config2 = await load(root);
    expect(config2.env).toStrictEqual({ ONE: "one", TWO: "two" });
  });

  it("merges programmatic extensions by key and replaces Compose configuration", async () => {
    const root = await createTempDir();
    await writeConfig(root, {
      compose: { files: ["old.yml"] },
      env: { BASE: "base", MODE: "old" },
      hooks: { bootstrap: "old", shutdown: "keep" },
      name: "project",
    });

    const config = await load(root, {
      compose: { files: ["new.yml"] },
      env: { MODE: "new" },
      hooks: { bootstrap: "new" },
      run: "echo configured",
    });

    expect(config).toStrictEqual({
      compose: { files: ["new.yml"], profiles: [] },
      env: { BASE: "base", MODE: "new" },
      hooks: { bootstrap: "new", shutdown: "keep" },
      name: "project",
      run: "echo configured",
    });
    await expect(load(root, { env: { WORKSPACE_NAME: "unsafe" }, run: "true" })).rejects.toThrow(
      "generated and cannot be overridden"
    );
  });

  it.each([
    {
      body: 'module.exports = { name: "project", run: "echo hello" }',
      extension: "js",
    },
    { body: '{ "name": "project", "run": "echo hello" }', extension: "json" },
    {
      body: '{ // config\n "name": "project", "run": "echo hello", }',
      extension: "jsonc",
    },
  ])("loads localhost.config.$extension", async ({ extension, body }) => {
    const root = await createTempDir();
    await writeFile(path.join(root, `localhost.config.${extension}`), body);
    const config2 = await load(root);
    expect(config2.name).toBe("project");
  });

  it.each([
    { name: "../escape" },
    { name: "UPPERCASE" },
    { name: "a".repeat(35) },
    { env: { COMPOSE_PROJECT_NAME: "override" } },
    { env: { PORTLESS_PREFIX: "override" } },
    { env: { WORKSPACE_NAME: "override" } },
    { hooks: { unknown: "true" } },
  ])("rejects invalid or conflicting fields: %j", (override) => {
    expect(ConfigSchema.safeParse({ ...base, ...override }).success).toBeFalsy();
  });

  it("accepts the longest name whose linked Compose project fits one DNS label", () => {
    const name = "a".repeat(34);
    expect(ConfigSchema.parse({ ...base, name }).name).toBe(name);
    expect(
      composeProject(label(name, "/projects/feature", true), "/projects/feature")
    ).toHaveLength(63);
  });
});
