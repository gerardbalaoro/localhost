import { readFile } from "node:fs/promises";
import path from "node:path";

import { loadConfig } from "c12";
import { z } from "zod";

import { merge } from "@/config/merge";
import { ConfigSchema } from "@/config/schema";
import type { Config, Extension } from "@/config/types";
import { errno } from "@/utils/error";

export async function load(root: string, extension: Extension = {}): Promise<Config> {
  const packageConfig = await (async () => {
    try {
      const contents = await readFile(path.join(root, "package.json"), "utf-8");

      return (
        z
          .object({ localhost: z.record(z.string(), z.unknown()).optional() })
          .parse(JSON.parse(contents)).localhost ?? {}
      );
    } catch (error) {
      if (errno(error, "ENOENT")) {
        return {};
      }

      throw error;
    }
  })();

  const { config } = await loadConfig<Extension>({
    cwd: root,
    defaultConfig: packageConfig,
    dotenv: false,
    name: "localhost",
    packageJson: false,
    rcFile: false,
  });

  const result = ConfigSchema.safeParse(merge(config, extension));

  if (!result.success) {
    const error = new Error(
      `Invalid localhost configuration. Check the localhost field in package.json or localhost.config.* at the workspace root:\n${z.prettifyError(result.error)}`
    );

    error.name = "ConfigError";
    throw error;
  }

  return result.data;
}
