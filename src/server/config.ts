import path from "node:path";
import { z } from "zod";
import { allowAnyAddress, refusePrivateAddresses, type AddressCheck } from "../crawler/address.js";

const environmentSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATA_DIR: z.string().min(1).default("./data"),
  ALLOW_PRIVATE_NETWORK: z.stringbool().default(false),
  ALLOWED_HOSTS: z.string().default("site2pdf.local"),
});

export interface Config {
  port: number;
  jobsFolder: string;
  checkAddress: AddressCheck;
  /** Values of the Host header that the API answers to. */
  allowedHosts: string[];
}

export function readConfig(environment: NodeJS.ProcessEnv = process.env): Config {
  const parsed = environmentSchema.safeParse(environment);
  if (!parsed.success) throw new Error(`Configuration problem:\n${z.prettifyError(parsed.error)}`);
  const { PORT, DATA_DIR, ALLOW_PRIVATE_NETWORK, ALLOWED_HOSTS } = parsed.data;
  const local = [PORT, VITE_PORT].flatMap((port) => [`127.0.0.1:${port}`, `localhost:${port}`]);
  const extra = ALLOWED_HOSTS.split(",").map((host) => host.trim().toLowerCase());
  return {
    port: PORT,
    jobsFolder: path.resolve(DATA_DIR, "jobs"),
    checkAddress: ALLOW_PRIVATE_NETWORK ? allowAnyAddress : refusePrivateAddresses,
    allowedHosts: [...local, ...extra.filter((host) => host !== "")],
  };
}

/** Vite forwards API calls during development and keeps its own address in the Host header. */
const VITE_PORT = 5173;
