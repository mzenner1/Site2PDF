import { z } from "zod";

/** The part of the job settings (SPEC section 3) that affects how one page is rendered. */
export const renderSettingsSchema = z.object({
  paperSize: z.enum(["Letter", "A4"]).default("Letter"),
  orientation: z.enum(["portrait", "landscape"]).default("portrait"),
  mediaType: z.enum(["screen", "print"]).default("screen"),
  cleanOverlays: z.boolean().default(true),
});

export type RenderSettings = z.infer<typeof renderSettingsSchema>;
