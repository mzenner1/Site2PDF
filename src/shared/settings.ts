import { z } from "zod";

/** The part of the job settings that affects how one page is rendered. */
export const renderSettingsSchema = z.object({
  paperSize: z.enum(["Letter", "A4"]).default("Letter"),
  orientation: z.enum(["portrait", "landscape"]).default("portrait"),
  mediaType: z.enum(["screen", "print"]).default("screen"),
  cleanOverlays: z.boolean().default(true),
});

/** SPEC section 3. */
export const jobSettingsSchema = renderSettingsSchema.extend({
  maxPages: z.number().int().min(1).max(5_000).default(200),
  maxDepth: z.number().int().min(0).max(50).default(10),
  concurrency: z.number().int().min(1).max(8).default(3),
  delayMs: z.number().int().min(0).max(10_000).default(500),
  includeSubdomains: z.boolean().default(false),
  pathPrefix: z.string().max(2_000).startsWith("/").optional(),
  excludePatterns: z.array(z.string().min(1).max(500)).max(50).default([]),
  respectRobots: z.boolean().default(true),
});

export type RenderSettings = z.infer<typeof renderSettingsSchema>;
export type JobSettings = z.infer<typeof jobSettingsSchema>;
