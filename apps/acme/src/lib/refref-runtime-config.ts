import { z } from "zod";
export const runtimeConfigSchema = z.strictObject({
  projectId: z.string().min(1),
  apiKey: z.string().min(1),
  clientSecret: z.string().min(1),
  programId: z.string().min(1),
  // The secret of the RefRef webhook endpoint that sends ACME its Rewards.
  webhookSecret: z.string().min(1).optional(),
});
export type RefRefRuntimeConfig = z.infer<typeof runtimeConfigSchema>;
/** The Project credentials of the server environment. */
export function getRefRefConfig(): RefRefRuntimeConfig {
  return runtimeConfigSchema.parse({
    projectId: process.env.REFREF_PROJECT_ID,
    apiKey: process.env.REFREF_API_KEY,
    clientSecret: process.env.REFREF_CLIENT_SECRET,
    programId: process.env.REFREF_PROGRAM_ID,
    webhookSecret: process.env.REFREF_WEBHOOK_SECRET || undefined,
  });
}
