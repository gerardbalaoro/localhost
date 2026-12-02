import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { Identity } from "@/process/identity";
import { SessionSchema, SessionVersionSchema } from "@/session/schema";
import type { Session } from "@/session/types";
import { errno, toError } from "@/utils/error";
import { hash } from "@/utils/hash";
import { Workspaces } from "@/workspace/resolve";
import type { Workspace } from "@/workspace/resolve";

/** The platform's per-user state directory. */
function stateHome(env: NodeJS.ProcessEnv): string {
  if (process.platform === "darwin") {
    return path.join(homedir(), "Library", "Application Support");
  }

  if (process.platform === "win32") {
    return env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local");
  }

  // An empty XDG variable means unset, per the XDG Base Directory specification.
  const xdg = env.XDG_STATE_HOME;

  return xdg === undefined || xdg === "" ? path.join(homedir(), ".local", "state") : xdg;
}

// Windows refuses to replace a file while another process (a reader, an antivirus scan) has it open.
const ReplaceAttempts = 10;

async function replace(from: string, to: string, attempt = 1): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    if (attempt >= ReplaceAttempts || !errno(error, "EPERM", "EACCES", "EBUSY")) {
      throw error;
    }

    await delay(attempt * 20);
    await replace(from, to, attempt + 1);
  }
}

function directory(env: NodeJS.ProcessEnv = process.env): string {
  if (env.LOCALHOST_STATE_DIR) {
    return env.LOCALHOST_STATE_DIR;
  }

  return path.join(stateHome(env), "gblab", "localhost");
}

/** Session state for one worktree, keyed by its canonical root. */
export class Store {
  readonly workspace: Pick<Workspace, "root">;
  readonly directory: string;
  readonly file: string;
  readonly lockTarget: string;
  readonly snapshotFile: string;
  readonly stopFile: string;
  private prepared?: Promise<string | undefined>;

  constructor(workspace: Pick<Workspace, "root">, base = directory()) {
    this.workspace = workspace;
    // Key by canonical root, so changing config.name cannot bypass an active lock.
    this.directory = path.join(base, "workspaces", hash(workspace.root));
    this.file = path.join(this.directory, "session.json");
    this.lockTarget = path.join(this.directory, "owner");
    this.snapshotFile = path.join(this.directory, "compose.json");
    this.stopFile = path.join(this.directory, "stop");
  }

  /** Opens the store for the Git worktree containing `cwd`. */
  static async open(cwd = process.cwd()): Promise<Store> {
    return new Store(await Workspaces.git(cwd));
  }

  /** Whether the session's owner process is still the one that wrote it. */
  static async alive(session: Session): Promise<boolean> {
    return await Identity.matches({ pid: session.pid, startToken: session.ownerStartToken });
  }

  async prepare(): Promise<void> {
    this.prepared ??= mkdir(this.directory, { mode: 0o700, recursive: true });

    try {
      await this.prepared;
    } catch (error) {
      this.prepared = undefined;
      throw error;
    }
  }

  async read(): Promise<Session | undefined> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.file, "utf-8"));

      if (!SessionVersionSchema.safeParse(raw).success) {
        throw new Error(
          "it was written by an incompatible localhost version. Stop the session with that version, or delete the file after its processes exit."
        );
      }

      const parsed = SessionSchema.parse(raw);

      if (parsed.root !== this.workspace.root) {
        throw new Error("Session workspace root does not match");
      }

      return parsed;
    } catch (error) {
      if (errno(error, "ENOENT")) {
        return undefined;
      }

      throw new Error(`Cannot read session ${this.file}: ${toError(error).message}`, {
        cause: error,
      });
    }
  }

  /** The session, if its owner is still running. */
  async active(): Promise<Session | undefined> {
    const session = await this.read();

    return session && (await Store.alive(session)) ? session : undefined;
  }

  /** The saved environment of the running session. */
  async env(): Promise<Record<string, string>> {
    const session = await this.active();

    if (session?.status !== "running") {
      const error = new Error(
        `No active localhost session for "${session?.workspace ?? this.workspace.root}".\nRun \`localhost start\` first.`
      );

      error.name = "SessionMissingError";
      throw error;
    }

    return { ...session.env };
  }

  async write(session: Session): Promise<void> {
    await this.prepare();
    const temp = `${this.file}.${randomUUID()}.tmp`;

    try {
      await writeFile(temp, JSON.stringify(session, null, 2), { flag: "wx", mode: 0o600 });
      await replace(temp, this.file);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    const session = await this.read();

    if (session?.id === id) {
      await rm(this.snapshotFile, { force: true });
      await rm(this.stopFile, { force: true });
      await rm(this.file, { force: true });
    }
  }
}
