import { intro, log } from "@clack/prompts";

import { output } from "@/ui/command";
import type { Output } from "@/ui/follow";

export interface UI {
  start: (workspace: string) => void;
  output: (command: string, lines: number) => Output;
  info: (message: string) => void;
  error: (message: string) => void;
}

export const UI: UI = {
  error: (message) => {
    log.error(message);
  },
  info: (message) => {
    log.info(message);
  },
  output,
  start: (workspace) => {
    intro(`localhost · ${workspace}`);
  },
};
