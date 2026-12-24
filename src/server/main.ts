import { existsSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { z } from "zod";

const { PORT } = z.object({ PORT: z.coerce.number().int().min(1).max(65535).default(3000) }).parse(process.env);

const app = Fastify({ logger: { level: "warn" } });
const webRoot = path.resolve("dist/web");
// In development Vite serves the UI, and there may be no build yet.
if (existsSync(webRoot)) await app.register(fastifyStatic, { root: webRoot });

await app.listen({ host: "127.0.0.1", port: PORT });
console.log(`Site to PDF server: http://127.0.0.1:${PORT}`);
