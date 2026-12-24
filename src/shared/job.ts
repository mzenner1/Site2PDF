import { z } from "zod";
import { jobSettingsSchema } from "./settings.js";

export const jobStatusSchema = z.enum(["queued", "running", "completed", "cancelled", "failed", "interrupted"]);
export const pageStatusSchema = z.enum(["queued", "rendering", "done", "skipped", "blocked", "failed"]);
export const skipReasonSchema = z.enum([
  "duplicate",
  "robots",
  "out_of_scope",
  "crawl_trap",
  "not_html",
  "limit_reached",
  "cancelled",
]);

export const jobSchema = z.object({
  id: z.uuid(),
  startUrl: z.string(),
  settings: jobSettingsSchema,
  status: jobStatusSchema,
  error: z.string().optional(),
  warnings: z.array(z.string()),
  truncated: z.boolean(),
  /** Known pages left unvisited because of the page limit. */
  unvisited: z.number().int().default(0),
  counts: z.record(pageStatusSchema, z.number().int()),
  createdAt: z.string(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
});

export const pageRecordSchema = z.object({
  id: z.number().int(),
  url: z.string(),
  finalUrl: z.string().optional(),
  title: z.string().optional(),
  depth: z.number().int(),
  status: pageStatusSchema,
  skipReason: skipReasonSchema.optional(),
  httpStatus: z.number().int().optional(),
  error: z.string().optional(),
  warnings: z.array(z.string()),
  attempts: z.number().int(),
  file: z.string().optional(),
  bytes: z.number().int().optional(),
});

export const manifestSchema = z.object({ job: jobSchema, pages: z.array(pageRecordSchema) });

export type JobStatus = z.infer<typeof jobStatusSchema>;
export type PageStatus = z.infer<typeof pageStatusSchema>;
export type SkipReason = z.infer<typeof skipReasonSchema>;
export type Job = z.infer<typeof jobSchema>;
export type PageRecord = z.infer<typeof pageRecordSchema>;
export type Manifest = z.infer<typeof manifestSchema>;
