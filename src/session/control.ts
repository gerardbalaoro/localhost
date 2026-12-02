import { readFile, writeFile } from "node:fs/promises";
import { setInterval as interval } from "node:timers/promises";

import type { Store } from "@/session/store";
import type { Session } from "@/session/types";
import { errno } from "@/utils/error";

// Windows cannot deliver SIGTERM to another process: `process.kill` ends it without cleanup. There,
// `localhost stop` leaves a request beside the session, and the owner raises SIGTERM in itself so
// both platforms stop through the same handlers.
const isWindows = process.platform === "win32";

const RequestInterval = 250;

/** Asks the session owner to stop and clean up. */
async function request(store: Store, session: Session): Promise<void> {
  if (isWindows) {
    await writeFile(store.stopFile, session.id, { mode: 0o600 });

    return;
  }

  try {
    process.kill(session.pid, "SIGTERM");
  } catch (error) {
    if (!errno(error, "ESRCH")) {
      throw error;
    }
  }
}

async function isRequested(store: Store, id: string): Promise<boolean> {
  try {
    return (await readFile(store.stopFile, "utf-8")) === id;
  } catch (error) {
    if (errno(error, "ENOENT")) {
      return false;
    }

    throw error;
  }
}

/** Delivers stop requests for session `id` to this process as SIGTERM. Returns a disposer. */
function listen(store: Store, id: string): () => void {
  const controller = new AbortController();

  if (isWindows) {
    void (async () => {
      const ticks = interval(RequestInterval, undefined, { ref: false, signal: controller.signal });

      for await (const _ of ticks) {
        if (await isRequested(store, id)) {
          process.emit("SIGTERM", "SIGTERM");

          return;
        }
      }
    })().catch(() => {
      // Ends when disposed. An unreadable request leaves Ctrl+C and `localhost stop`'s timeout.
    });
  }

  return () => {
    controller.abort();
  };
}

export const Control = { listen, request };
