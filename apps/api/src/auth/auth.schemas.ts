import { z } from "zod";

export const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(1024),
    organizationId: z.string().uuid()
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
