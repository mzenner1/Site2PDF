import path from "node:path";
import { buildApp } from "./app.js";
import { readConfig } from "./config.js";
import { JobManager } from "./job-manager.js";
import { Storage } from "./storage.js";

const { port, jobsFolder, checkAddress, allowedHosts } = readConfig();
const storage = new Storage(jobsFolder);
const manager = await JobManager.open({ storage, checkAddress, onProblem: (message) => console.warn(message) });
const app = await buildApp({ manager, storage, jobsFolder, allowedHosts, webFolder: path.resolve("dist/web") });

let closing = false;
async function shutDown(): Promise<void> {
  if (closing) return;
  closing = true;
  // Jobs first: a waiting cancel request can then still be answered.
  await manager.close();
  await app.close();
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    shutDown().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  });
}

await app.listen({ host: "127.0.0.1", port });
console.log(`Site to PDF server: http://127.0.0.1:${port}`);
