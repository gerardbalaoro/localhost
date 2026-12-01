import { z } from "zod";

import { GeneratedVariables } from "@/workspace/env";
import { NameLimit } from "@/workspace/name";

export const ComposeSchema = z
  .object({
    files: z.array(z.string().min(1)).default([]),
    profiles: z.array(z.string().min(1)).default([]),
  })
  .strict();

export const ConfigSchema = z
  .object({
    compose: ComposeSchema.optional(),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/u), z.string()).default({}),
    hooks: z
      .object({ bootstrap: z.string().min(1).optional(), shutdown: z.string().min(1).optional() })
      .strict()
      .default({}),
    name: z
      .string()
      .max(NameLimit)
      .regex(
        /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u,
        "Use a lowercase DNS label starting with a letter"
      ),
    run: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    for (const key of GeneratedVariables) {
      if (key in config.env) {
        ctx.addIssue({
          code: "custom",
          message: `${key} is generated and cannot be overridden`,
          path: ["env", key],
        });
      }
    }
  });
