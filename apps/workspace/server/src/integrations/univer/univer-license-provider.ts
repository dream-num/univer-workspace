import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonWebKey } from "node:crypto";

import { logger } from "../../logging/logger.js";
import {
  createDerivativeInstallKey,
  DerivativeLicenseClient,
  DerivativeLicenseError,
  restoreDerivativeInstallKey,
  sha256Hex,
  type DerivativeLicenseGrant,
} from "./derivative-license-client.js";
import type { UniverLicenseCredentials } from "./univer-license.js";

const DEFAULT_MANIFEST_FILE = fileURLToPath(
  new URL("./derivative-manifest.txt", import.meta.url)
);
const STATE_VERSION = 1;
const MIN_REFRESH_DELAY_MS = 1_000;
const MAX_SCHEDULE_DELAY_MS = 24 * 60 * 60 * 1000;
const TRANSIENT_RETRY_BASE_MS = 60_000;
const TRANSIENT_RETRY_MAX_MS = 60 * 60_000;
const PERMANENT_RETRY_BASE_MS = 30 * 60_000;
const PERMANENT_RETRY_MAX_MS = 6 * 60 * 60_000;
const AUTH_RETRY_BASE_MS = 15 * 60_000;
const AUTH_RETRY_MAX_MS = 6 * 60 * 60_000;

/**
 * Server-side Univer License source. Consumers read current credentials and
 * subscribe to changes instead of freezing the startup License.
 */
export interface UniverLicenseProvider {
  current(): UniverLicenseCredentials;
  subscribe(listener: (credentials: UniverLicenseCredentials) => void): () => void;
  initialize(): Promise<void>;
  dispose(): Promise<void>;
}

export interface UniverDerivativeLicenseConfig {
  readonly baseUrl: string;
  readonly manifestFile?: string;
  readonly stateFile: string;
  readonly featureId?: string;
}

export interface UniverLicenseProviderOptions {
  readonly credentials: UniverLicenseCredentials;
  readonly derivative: UniverDerivativeLicenseConfig | null;
  readonly now?: () => number;
  readonly fetch?: typeof fetch;
}

interface DerivativeLicenseState {
  readonly version: 1;
  readonly manifestDigest: string;
  readonly installId: string;
  readonly installToken: string;
  readonly installPrivateKey: JsonWebKey;
  readonly license: string;
  readonly licenseKey: string;
  readonly notAfter: number;
  readonly refreshAfter: number;
  readonly updatedAt: number;
}

export class UniverLicenseProviderImpl implements UniverLicenseProvider {
  readonly #derivative: UniverDerivativeLicenseConfig | null;
  readonly #client: DerivativeLicenseClient | undefined;
  readonly #now: () => number;
  readonly #listeners = new Set<
    (credentials: UniverLicenseCredentials) => void
  >();
  #current: UniverLicenseCredentials;
  #state: DerivativeLicenseState | undefined;
  #manifest: string | null = null;
  #manifestDigest: string | null = null;
  #initialization: Promise<void> | undefined;
  #running: Promise<void> | undefined;
  #timer: NodeJS.Timeout | undefined;
  #failures = 0;
  #disposed = false;

  constructor(options: UniverLicenseProviderOptions) {
    this.#current = options.credentials;
    this.#derivative = options.derivative;
    this.#now = options.now ?? Date.now;
    this.#client = options.derivative
      ? new DerivativeLicenseClient({
          baseUrl: options.derivative.baseUrl,
          ...(options.derivative.featureId
            ? { featureId: options.derivative.featureId }
            : {}),
          ...(options.now ? { now: options.now } : {}),
          ...(options.fetch ? { fetch: options.fetch } : {}),
        })
      : undefined;
  }

  current(): UniverLicenseCredentials {
    return this.#current;
  }

  subscribe(
    listener: (credentials: UniverLicenseCredentials) => void
  ): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  initialize(): Promise<void> {
    this.#initialization ??= this.#initialize();
    return this.#initialization;
  }

  /** Run one enrollment/refresh attempt immediately. Mainly useful in tests. */
  async refreshNow(): Promise<void> {
    if (this.#disposed) return;
    this.#clearTimer();
    await this.#runOnce();
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#clearTimer();
    this.#listeners.clear();
    await this.#running;
  }

  async #initialize(): Promise<void> {
    if (!this.#derivative) return;
    try {
      await this.#loadState();
      if (
        this.#state &&
        this.#state.notAfter > Math.floor(this.#now() / 1000)
      ) {
        this.#apply(this.#state);
      }
      await this.#readManifest();
      if (this.#manifest === null) {
        logger.warn(
          "Univer derivative License manifest is missing or empty; keeping the configured or bundled License"
        );
        return;
      }
      const now = Math.floor(this.#now() / 1000);
      if (
        this.#state &&
        this.#state.manifestDigest === this.#manifestDigest &&
        now < Math.min(this.#state.refreshAfter, this.#state.notAfter)
      ) {
        this.#scheduleAt(
          Math.min(this.#state.refreshAfter, this.#state.notAfter) * 1000
        );
        return;
      }
      this.#scheduleAt(0);
    } catch (error) {
      logger.warn({ err: error }, "Initialize Univer derivative License failed");
    }
  }

  async #loadState(): Promise<void> {
    const derivative = this.#derivative;
    if (!derivative) return;
    let text: string;
    try {
      text = await readFile(derivative.stateFile, "utf8");
    } catch (error) {
      if (isNotFound(error)) return;
      logger.warn(
        { err: error, path: derivative.stateFile },
        "Read Univer License state failed"
      );
      return;
    }
    const state = parseState(text);
    if (state === null) {
      logger.warn(
        { path: derivative.stateFile },
        "Univer License state is invalid and will be replaced"
      );
      return;
    }
    this.#state = state;
  }

  async #readManifest(): Promise<void> {
    const derivative = this.#derivative;
    if (!derivative) return;
    const path = derivative.manifestFile ?? DEFAULT_MANIFEST_FILE;
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if (isNotFound(error)) {
        this.#manifest = null;
        this.#manifestDigest = null;
        return;
      }
      throw error;
    }
    const manifest = parseManifestText(text);
    this.#manifest = manifest;
    this.#manifestDigest = manifest === null ? null : sha256Hex(manifest);
  }

  #scheduleAt(timestampMs: number): void {
    if (this.#disposed) return;
    this.#clearTimer();
    const delay = Math.min(
      MAX_SCHEDULE_DELAY_MS,
      Math.max(0, timestampMs - this.#now())
    );
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#runOnce();
    }, delay);
    this.#timer.unref();
  }

  #clearTimer(): void {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }

  async #runOnce(): Promise<void> {
    if (this.#disposed) return;
    if (this.#running) {
      await this.#running;
      return;
    }
    this.#running = this.#attempt().finally(() => {
      this.#running = undefined;
    });
    await this.#running;
  }

  async #attempt(): Promise<void> {
    const derivative = this.#derivative;
    const client = this.#client;
    const manifest = this.#manifest;
    if (!derivative || !client || manifest === null) return;
    const digest = this.#manifestDigest ?? sha256Hex(manifest);
    const state = this.#state;
    try {
      if (state && state.manifestDigest === digest) {
        const now = Math.floor(this.#now() / 1000);
        const nextDue = Math.min(state.refreshAfter, state.notAfter);
        if (now < nextDue) {
          this.#scheduleAt(nextDue * 1000);
          return;
        }
        const grant = await client.refresh({
          installId: state.installId,
          installToken: state.installToken,
          installKey: restoreDerivativeInstallKey(state.installPrivateKey),
        });
        this.#failures = 0;
        const next = nextState(grant, {
          manifestDigest: digest,
          installId: state.installId,
          installToken: state.installToken,
          installPrivateKey: state.installPrivateKey,
          now: this.#now(),
        });
        await this.#saveState(next);
        this.#apply(next);
        logger.info(
          {
            notAfter: next.notAfter,
            refreshAfter: next.refreshAfter,
          },
          "Univer derivative License refreshed"
        );
        this.#scheduleAt(
          Math.max(next.refreshAfter * 1000, this.#now() + MIN_REFRESH_DELAY_MS)
        );
        return;
      }

      const installKey = createDerivativeInstallKey();
      const enrollment = await client.enroll({ manifest, installKey });
      this.#failures = 0;
      const next = nextState(enrollment, {
        manifestDigest: digest,
        installId: enrollment.installId,
        installToken: enrollment.installToken,
        installPrivateKey: installKey.privateKeyJwk,
        now: this.#now(),
      });
      await this.#saveState(next);
      this.#apply(next);
      logger.info(
        {
          notAfter: next.notAfter,
          refreshAfter: next.refreshAfter,
        },
        "Univer derivative License enrolled"
      );
      this.#scheduleAt(
        Math.max(next.refreshAfter * 1000, this.#now() + MIN_REFRESH_DELAY_MS)
      );
    } catch (error) {
      this.#failures += 1;
      const code =
        error instanceof DerivativeLicenseError ? error.code : "UNKNOWN_ERROR";
      logger.warn(
        { code, failure: this.#failures },
        "Univer derivative License refresh failed"
      );
      this.#scheduleAt(this.#now() + this.#retryDelay(code, this.#failures));
    }
  }

  #retryDelay(code: string, failures: number): number {
    // INSTALL_UNAUTHENTICATED can mean that an operator revoked this
    // installation. Never clear the state and enroll again automatically,
    // because that would bypass the revocation; keep backing off refresh.
    const [base, max] =
      code === "INSTALL_UNAUTHENTICATED"
        ? [AUTH_RETRY_BASE_MS, AUTH_RETRY_MAX_MS]
        : code === "PRODUCT_NOT_DERIVATIVE" ||
            code === "PRODUCT_DISABLED" ||
            code === "VERSION_BLOCKED"
          ? [PERMANENT_RETRY_BASE_MS, PERMANENT_RETRY_MAX_MS]
          : [TRANSIENT_RETRY_BASE_MS, TRANSIENT_RETRY_MAX_MS];
    const exponent = Math.min(Math.max(failures - 1, 0), 8);
    return Math.min(base * 2 ** exponent, max);
  }

  async #saveState(state: DerivativeLicenseState): Promise<void> {
    const derivative = this.#derivative;
    if (!derivative) return;
    await mkdir(dirname(derivative.stateFile), { recursive: true });
    const temporary = `${derivative.stateFile}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      await rename(temporary, derivative.stateFile);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
    this.#state = state;
  }

  #apply(grant: UniverLicenseCredentials): void {
    if (
      this.#current.license === grant.license &&
      this.#current.licenseKey === grant.licenseKey
    ) {
      return;
    }
    this.#current = {
      license: grant.license,
      licenseKey: grant.licenseKey,
    };
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.#current);
      } catch (error) {
        logger.error({ err: error }, "Univer License listener failed");
      }
    }
  }
}

export function createUniverLicenseProvider(
  options: UniverLicenseProviderOptions
): UniverLicenseProviderImpl {
  return new UniverLicenseProviderImpl(options);
}

function nextState(
  grant: DerivativeLicenseGrant,
  identity: {
    readonly manifestDigest: string;
    readonly installId: string;
    readonly installToken: string;
    readonly installPrivateKey: JsonWebKey;
    readonly now: number;
  }
): DerivativeLicenseState {
  return {
    version: STATE_VERSION,
    manifestDigest: identity.manifestDigest,
    installId: identity.installId,
    installToken: identity.installToken,
    installPrivateKey: identity.installPrivateKey,
    license: grant.license,
    licenseKey: grant.licenseKey,
    notAfter: grant.notAfter,
    refreshAfter: grant.refreshAfter,
    updatedAt: identity.now,
  };
}

function parseState(text: string): DerivativeLicenseState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (
    record.version !== STATE_VERSION ||
    !isNonEmptyString(record.manifestDigest) ||
    !isNonEmptyString(record.installId) ||
    !isNonEmptyString(record.installToken) ||
    !isPrivateJwk(record.installPrivateKey) ||
    !isNonEmptyString(record.license) ||
    !isNonEmptyString(record.licenseKey) ||
    !isPositiveInteger(record.notAfter) ||
    !isPositiveInteger(record.refreshAfter) ||
    !isNonNegativeInteger(record.updatedAt)
  ) {
    return null;
  }
  return {
    version: STATE_VERSION,
    manifestDigest: record.manifestDigest,
    installId: record.installId,
    installToken: record.installToken,
    installPrivateKey: record.installPrivateKey,
    license: record.license,
    licenseKey: record.licenseKey,
    notAfter: record.notAfter,
    refreshAfter: record.refreshAfter,
    updatedAt: record.updatedAt,
  };
}

/** Keep comment lines and blank lines; a signed manifest is one line. */
export function parseManifestText(text: string): string | null {
  const manifest = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .join("");
  return manifest === "" ? null : manifest;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPrivateJwk(value: unknown): value is JsonWebKey {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.kty === "EC" &&
    record.crv === "P-256" &&
    isNonEmptyString(record.x) &&
    isNonEmptyString(record.y) &&
    isNonEmptyString(record.d)
  );
}

function isNotFound(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}
