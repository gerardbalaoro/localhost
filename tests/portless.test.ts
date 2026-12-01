import { describe, expect, it } from "vitest";

import { Portless } from "@/portless";
import type { Executor } from "@/process/run";

function reporting(stdout: string, code = 0): Executor {
  return async () => await Promise.resolve({ code, stderr: "", stdout });
}

const options = { cwd: "/projects/app", env: {} };

describe("Portless version check", () => {
  it.each(["0.18.1", "portless v0.18.2", "0.19.0", "1.0.0"])(
    "accepts supported version %s",
    async (version) => {
      await expect(Portless.check(options, reporting(version))).resolves.toBeUndefined();
    }
  );

  it.each([
    { code: 0, stdout: "0.18.0" },
    { code: 0, stdout: "0.9.9" },
    { code: 0, stdout: "unknown" },
    { code: 127, stdout: "0.18.1" },
  ])("rejects missing or unsupported Portless: %j", async ({ code, stdout }) => {
    await expect(Portless.check(options, reporting(stdout, code))).rejects.toThrow(
      "Install Portless 0.18.1 or newer"
    );
  });

  it.each(["0", "false", "skip"])("rejects PORTLESS=%s", async (value) => {
    await expect(
      Portless.check({ ...options, env: { PORTLESS: value } }, reporting("0.18.1"))
    ).rejects.toThrow("PORTLESS must be enabled");
  });
});
