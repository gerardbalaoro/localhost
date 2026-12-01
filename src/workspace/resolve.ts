import { realpath } from "node:fs/promises";

import { capture } from "@/process/capture";
import { name as label } from "@/workspace/name";

export interface GitWorkspace {
  root: string;
  gitDir: string;
  commonDir: string;
  isLinked: boolean;
}

export interface Workspace extends GitWorkspace {
  name: string;
  project: string;
}

// One call reports all three paths, one per line (Git 2.31+).
const Flags = ["--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"];

async function revParse(cwd: string): Promise<string> {
  try {
    return await capture("git", ["rev-parse", ...Flags], { cwd });
  } catch (error) {
    throw new Error("Run localhost inside a Git working tree.", { cause: error });
  }
}

async function git(cwd = process.cwd()): Promise<GitWorkspace> {
  const stdout = await revParse(cwd);

  // Canonical paths keep symlinked checkouts on the same session and lock.
  const [root = "", gitDir = "", commonDir = ""] = await Promise.all(
    stdout
      .trim()
      .split(/\r?\n/u)
      .map(async (entry) => await realpath(entry))
  );

  return { commonDir, gitDir, isLinked: gitDir !== commonDir, root };
}

function name(project: string, checkout: GitWorkspace): Workspace {
  return {
    ...checkout,
    name: label(project, checkout.root, checkout.isLinked),
    project,
  };
}

async function resolve(project: string, cwd = process.cwd()): Promise<Workspace> {
  return name(project, await git(cwd));
}

export const Workspaces = { git, name, resolve };
