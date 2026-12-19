import type { Logger } from "pino";
import { safeErrorFields } from "../shared/logging.js";
import { UNIVER_LICENSE } from "./license.js";

const REFRESH_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 5_000;

/** Runtime license supplied to Univer clients, workers and render runtimes. */
export interface UniverLicenseSource {
  current(): string;
  close(): void;
}

/** A fixed source: the configured override, or the bundled development license. */
export function createBundledUniverLicenseSource(
  configured: string | undefined,
): UniverLicenseSource {
  const license = configured?.trim() ? configured : UNIVER_LICENSE;
  return {
    current: () => license,
    close: () => {},
  };
}

export interface WorkspaceUniverLicenseSource extends UniverLicenseSource {
  initialize(): Promise<void>;
  refresh(): Promise<void>;
}

export interface WorkspaceUniverLicenseSourceOptions {
  readonly transportOrigin: string;
  readonly configured?: string;
  readonly logger: Logger;
  readonly fetch?: typeof fetch;
  readonly refreshIntervalMs?: number;
}

/**
 * Reads the current Workspace runtime license from `GET /api/univer-license`, the same
 * endpoint the Workspace Browser uses. A configured license wins and disables the fetch;
 * otherwise the bundled license remains the fallback until a response arrives and stays
 * in use when Workspace is unreachable or returns no license.
 */
export function createWorkspaceUniverLicenseSource(
  options: WorkspaceUniverLicenseSourceOptions,
): WorkspaceUniverLicenseSource {
  const configured = options.configured?.trim();
  let current = configured || UNIVER_LICENSE;
  const fetchImpl = options.fetch ?? fetch;
  const url = new URL("/api/univer-license", options.transportOrigin);
  let timer: ReturnType<typeof setInterval> | undefined;
  let refreshing: Promise<void> | undefined;

  async function refreshOnce(): Promise<void> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      options.logger.warn(
        { ...safeErrorFields(error) },
        "Workspace Univer License request failed; keeping the current License",
      );
      return;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      options.logger.warn(
        { status: response.status },
        "Workspace Univer License response failed; keeping the current License",
      );
      return;
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      options.logger.warn(
        { ...safeErrorFields(error) },
        "Workspace Univer License response was invalid; keeping the current License",
      );
      return;
    }
    const license =
      typeof body === "object" && body !== null && "license" in body
        ? (body as { readonly license?: unknown }).license
        : undefined;
    if (typeof license !== "string" || license.trim() === "") return;
    if (license === current) return;
    current = license;
    options.logger.info("Workspace Univer License updated");
  }
  function refresh(): Promise<void> {
    return (refreshing ??= refreshOnce().finally(() => {
      refreshing = undefined;
    }));
  }

  return {
    current: () => current,
    refresh,
    async initialize() {
      if (configured) return;
      await refresh();
      if (timer !== undefined) return;
      timer = setInterval(
        () => void refresh(),
        options.refreshIntervalMs ?? REFRESH_INTERVAL_MS,
      );
      timer.unref();
    },
    close() {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    },
  };
}
