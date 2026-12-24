import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { pageStatusSchema } from "../shared/job.js";
import { jobSettingsSchema } from "../shared/settings.js";
import { InvalidUrlError, parseStartUrl } from "../shared/url.js";
import { ApiError } from "./errors.js";
import type { JobManager } from "./job-manager.js";
import type { Storage } from "./storage.js";
import { openZip, zipFileName } from "./zip.js";

export interface AppOptions {
  manager: JobManager;
  storage: Storage;
  jobsFolder: string;
  allowedHosts: string[];
  /** The built UI. Skipped when it does not exist, as during development. */
  webFolder: string;
}

const createSchema = z.strictObject({
  url: z.string().min(1).max(2_000),
  settings: z.strictObject(jobSettingsSchema.shape).prefault({}),
});
const jobParams = z.object({ id: z.uuid() });
const pageParams = jobParams.extend({ pageId: z.coerce.number().int().min(1) });
const pagesQuery = z.object({
  status: pageStatusSchema.optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

/** The interface shows text from crawled sites, so allow no code or content but our own. */
const WEB_POLICY = "default-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

export async function buildApp({ manager, storage, jobsFolder, allowedHosts, webFolder }: AppOptions) {
  const app = Fastify({ logger: { level: "warn" }, bodyLimit: 256 * 1024, forceCloseConnections: true });
  app.addHook("onRequest", async (request, reply) => {
    checkCaller(request, allowedHosts);
    // Files from crawled sites are served from here. Never let a browser guess their type.
    reply.header("x-content-type-options", "nosniff");
    reply.header("content-security-policy", "frame-ancestors 'self'");
  });
  app.setErrorHandler(sendError);
  app.setNotFoundHandler(() => {
    throw new ApiError(404, "not_found", "There is nothing at this address.");
  });

  await app.register(fastifyStatic, { root: jobsFolder, serve: false });
  if (existsSync(webFolder)) {
    await app.register(fastifyStatic, {
      root: webFolder,
      decorateReply: false,
      setHeaders: (reply) => void reply.header("content-security-policy", WEB_POLICY),
    });
  }
  addRoutes(app, manager, storage);
  return app;
}

function addRoutes(app: FastifyInstance, manager: JobManager, storage: Storage): void {
  app.post("/api/jobs", async (request, reply) => {
    const { url, settings } = parse(createSchema, request.body);
    const job = await manager.create(parseStartUrl(url).href, settings);
    return reply.status(201).send(job);
  });

  app.get("/api/jobs", () => ({ jobs: manager.list() }));

  app.get("/api/jobs/:id", (request) => manager.get(parse(jobParams, request.params).id).job);

  app.get("/api/jobs/:id/pages", (request) => {
    const { id } = parse(jobParams, request.params);
    const { status, offset, limit } = parse(pagesQuery, request.query);
    const { pages } = manager.get(id);
    const matching = status ? pages.filter((page) => page.status === status) : pages;
    return { total: matching.length, offset, limit, pages: matching.slice(offset, offset + limit) };
  });

  app.post("/api/jobs/:id/cancel", (request) => manager.cancel(parse(jobParams, request.params).id));

  app.get("/api/jobs/:id/pages/:pageId/pdf", (request, reply) => {
    const { id, pageId } = parse(pageParams, request.params);
    const file = manager.get(id).pages.find((page) => page.id === pageId)?.file;
    if (!file) throw new ApiError(404, "pdf_not_found", "There is no PDF for this page.");
    storage.pageFile(id, file); // Throws if the name is not one we generate.
    return reply.sendFile(`${id}/${file}`);
  });

  app.get("/api/jobs/:id/zip", async (request, reply) => {
    const { id } = parse(jobParams, request.params);
    const state = await manager.requireInactive(id, "The ZIP is available when the job has finished.");
    const { stream, length } = await openZip(state, storage);
    return reply
      .header("content-type", "application/zip")
      .header("content-length", length.toString())
      .header("content-disposition", `attachment; filename="${zipFileName(state)}"`)
      .send(stream);
  });

  app.delete("/api/jobs/:id", async (request, reply) => {
    await manager.delete(parse(jobParams, request.params).id);
    return reply.status(204).send();
  });
}

/** Stops other websites, open in the same browser, from using the app (SPEC section 10). */
function checkCaller({ headers }: FastifyRequest, allowedHosts: string[]): void {
  const host = headers.host?.toLowerCase() ?? "";
  if (!allowedHosts.includes(host)) {
    throw new ApiError(403, "forbidden_host", "This address is not allowed. Add it to ALLOWED_HOSTS to use it.");
  }
  if (headers.origin !== undefined && headers.origin !== `http://${host}`) {
    throw new ApiError(403, "forbidden_origin", "Requests from other websites are not allowed.");
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const message = result.error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
  throw new ApiError(400, "invalid_request", message);
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  const { status, code, message } = describe(error);
  if (status >= 500) request.log.error(error);
  return reply.status(status).send({ error: { code, message } });
}

function describe(error: unknown): { status: number; code: string; message: string } {
  if (error instanceof ApiError) return error;
  if (error instanceof InvalidUrlError) return { status: 400, code: "invalid_url", message: error.message };
  // Fastify's own complaints about a request, such as broken JSON.
  if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode < 500) {
    return { status: error.statusCode, code: "invalid_request", message: error.message };
  }
  return { status: 500, code: "internal_error", message: "Something went wrong. The server log has details." };
}
