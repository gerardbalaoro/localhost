import { hash } from "@/utils/hash";

const SuffixLength = 8;

const ComposePrefix = "containers-";

const DnsLabelLimit = 63;

// Compose project names become Portless hostname labels. Keep this limit in sync with
// `name()` and `composeProject()`: prefix, name, linked-worktree suffix, then checkout suffix.
export const NameLimit = DnsLabelLimit - ComposePrefix.length - 2 * (SuffixLength + 1);

function suffix(root: string): string {
  return hash(root).slice(0, SuffixLength);
}

export function name(project: string, root: string, isLinked: boolean): string {
  return isLinked ? `${project}-${suffix(root)}` : project;
}

export function composeProject(workspace: string, root: string): string {
  return `${ComposePrefix}${workspace}-${suffix(root)}`;
}
