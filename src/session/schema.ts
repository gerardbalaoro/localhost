import { z } from "zod";

import { ComposeStateSchema } from "@/compose";
import { IdentitySchema } from "@/process/identity";

export const SessionVersion = 1;

// Reads check the version first, so older files get an upgrade error instead of field errors.
export const SessionVersionSchema = z.object({ version: z.literal(SessionVersion) });

export const SessionSchema = z
  .object({
    compose: ComposeStateSchema.optional(),
    env: z.record(z.string(), z.string()),
    id: z.string(),
    ownerStartToken: z.string().optional(),
    pid: z.number().int().positive(),
    /** Every process tree the session started and has not yet reaped. */
    processes: z.array(IdentitySchema),
    root: z.string(),
    shutdown: z.string().optional(),
    startedAt: z.string(),
    status: z.enum(["starting", "running", "stopping"]),
    version: z.literal(SessionVersion),
    workspace: z.string(),
  })
  .strict();
