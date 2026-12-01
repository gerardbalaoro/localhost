import type { z } from "zod";

import type { ConfigSchema } from "@/config/schema";

export type Config = z.infer<typeof ConfigSchema>;

export type Extension = Partial<z.input<typeof ConfigSchema>>;
