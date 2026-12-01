import { errno } from "@/utils/error";

/** Turns SIGINT/SIGTERM into an abort signal and a conventional exit code until disposed. */
export function watch() {
  const controller = new AbortController();
  let code = 0;

  const interrupt = () => {
    code ||= 130;
    controller.abort();
  };

  const terminate = () => {
    code ||= 143;
    controller.abort();
  };

  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);

  const dispose = () => {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  };

  return {
    [Symbol.dispose]: dispose,
    dispose,
    getExitCode: () => code,
    signal: controller.signal,
  };
}

export function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return errno(error, "EPERM");
  }
}
