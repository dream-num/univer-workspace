import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import {
  UNIVER_LICENSE_ENV,
  workspaceUniverLicenseCachePath,
} from "./config.js";
import { UNIVER_LICENSE } from "./license.js";

const CACHE_VERSION = 1;
const CACHE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 5_000;

interface CachedUniverLicense {
  readonly version: typeof CACHE_VERSION;
  readonly origin: string;
  readonly license: string;
  readonly fetchedAt: number;
}

export interface WorkspaceUniverLicenseSourceOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly fetcher?: typeof fetch;
  readonly now?: () => number;
}

export interface WorkspaceUniverLicenseSource {
  /** Return the runtime license for an origin, using its local cache and the bundled license as offline fallbacks. */
  load(origin: string): Promise<string>;
}

/**
 * Resolves the runtime license the same way the Workspace Browser and MCP executor do.
 * An explicit UNIVER_LICENSE wins. Otherwise each Workspace origin keeps its own local cache,
 * refreshed from GET /api/univer-license; a stale cache and finally the bundled license cover
 * offline or older servers that do not serve the endpoint.
 */
export function createWorkspaceUniverLicenseSource(
  options: WorkspaceUniverLicenseSourceOptions,
): WorkspaceUniverLicenseSource {
  const now = options.now ?? Date.now;
  const fetcher = options.fetcher ?? fetch;
  const inFlight = new Map<string, Promise<string>>();

  async function load(origin: string): Promise<string> {
    const configured = options.env[UNIVER_LICENSE_ENV];
    if (configured !== undefined && configured.trim().length > 0) return configured;
    const normalized = new URL(origin).origin;
    const current = inFlight.get(normalized);
    if (current !== undefined) return await current;
    const pending = loadFromOrigin(normalized, options.env, fetcher, now).finally(() => {
      if (inFlight.get(normalized) === pending) inFlight.delete(normalized);
    });
    inFlight.set(normalized, pending);
    return await pending;
  }

  return { load };
}

async function loadFromOrigin(
  origin: string,
  env: NodeJS.ProcessEnv,
  fetcher: typeof fetch,
  now: () => number,
): Promise<string> {
  const cachePath = workspaceUniverLicenseCachePath(env, origin);
  const cached = await readCache(cachePath, origin);
  const nowMs = now();
  const age = cached === undefined ? undefined : nowMs - cached.fetchedAt;
  if (cached !== undefined && age !== undefined && age >= 0 && age < CACHE_TTL_MS) {
    return cached.license;
  }
  const fetched = await fetchLicense(origin, fetcher);
  if (fetched !== undefined) {
    await writeCache(cachePath, {
      version: CACHE_VERSION,
      origin,
      license: fetched,
      fetchedAt: nowMs,
    }).catch(() => undefined);
    return fetched;
  }
  return cached?.license ?? UNIVER_LICENSE;
}

async function fetchLicense(
  origin: string,
  fetcher: typeof fetch,
): Promise<string | undefined> {
  let response: Response;
  try {
    response = await fetcher(new URL("/api/univer-license", origin), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return undefined;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return undefined;
  }
  if (!isRecord(body)) return undefined;
  const license = body["license"];
  return typeof license === "string" && license.trim().length > 0 ? license : undefined;
}

async function readCache(
  path: string,
  origin: string,
): Promise<{ readonly license: string; readonly fetchedAt: number } | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (
    !isRecord(value) ||
    value["version"] !== CACHE_VERSION ||
    value["origin"] !== origin ||
    typeof value["license"] !== "string" ||
    value["license"].trim().length === 0 ||
    typeof value["fetchedAt"] !== "number" ||
    !Number.isFinite(value["fetchedAt"])
  ) {
    return undefined;
  }
  return { license: value["license"], fetchedAt: value["fetchedAt"] };
}

async function writeCache(path: string, value: CachedUniverLicense): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, undefined, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
