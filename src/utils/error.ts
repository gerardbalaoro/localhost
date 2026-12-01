/* oxlint-disable anti-slop/no-unknown-parameters -- Both helpers inspect values caught by `catch`, which are unknown by definition. */

/** Whether a caught value is a Node.js system error with one of the given codes. */
export function errno(error: unknown, ...codes: string[]): boolean {
  return error instanceof Error && "code" in error && codes.includes(String(error.code));
}

export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
