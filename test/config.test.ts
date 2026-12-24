import { expect, it } from "vitest";
import { readConfig } from "../src/server/config.js";

it("has safe defaults", async () => {
  const config = readConfig({});
  expect(config.port).toBe(3000);
  expect(config.allowedHosts).toEqual(["127.0.0.1:3000", "localhost:3000", "127.0.0.1:5173", "localhost:5173", "site2pdf.local"]);
  expect(await config.checkAddress("http://127.0.0.1/")).toBeDefined();
});

it("reads every variable", async () => {
  const config = readConfig({ PORT: "4000", DATA_DIR: "/x", ALLOW_PRIVATE_NETWORK: "true", ALLOWED_HOSTS: "A.test, b.test:81" });
  expect(config).toMatchObject({ port: 4000, jobsFolder: "/x/jobs" });
  expect(config.allowedHosts.slice(-2)).toEqual(["a.test", "b.test:81"]);
  expect(await config.checkAddress("http://127.0.0.1/")).toBeUndefined();
  expect((await readConfig({ ALLOW_PRIVATE_NETWORK: "false" }).checkAddress("http://127.0.0.1/"))).toBeDefined();
});

it.each([{ PORT: "abc" }, { PORT: "0" }, { ALLOW_PRIVATE_NETWORK: "perhaps" }])("rejects %j", (environment) => {
  expect(() => readConfig(environment)).toThrow("Configuration problem");
});
