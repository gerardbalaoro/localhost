/* oxlint-disable promise/prefer-await-to-callbacks -- execFile only exposes a callback API. */
import { execFile } from "node:child_process";

/** Runs a short-lived command without a shell. Resolves to its stdout; rejects on failure. */
export async function capture(
  file: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}
): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();

  execFile(file, args, { ...options, encoding: "utf-8", windowsHide: true }, (error, stdout) => {
    if (error) {
      reject(error);

      return;
    }

    resolve(stdout);
  });

  return await promise;
}
