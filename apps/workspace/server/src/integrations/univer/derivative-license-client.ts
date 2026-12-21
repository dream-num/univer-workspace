import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type JsonWebKey,
} from "node:crypto";

import type { UniverLicenseCredentials } from "./univer-license.js";

export const DERIVATIVE_LICENSE_ENROLL_PATH =
  "/universer-api/license/derivatives/enroll";
export const DERIVATIVE_LICENSE_REFRESH_PATH =
  "/universer-api/license/derivatives/refresh";

const DEFAULT_TIMEOUT_MS = 15_000;

export interface DerivativeInstallKey {
  readonly alg: "ES256";
  readonly privateKeyJwk: JsonWebKey;
  readonly publicKeyJwk: JsonWebKey;
}

export interface DerivativeLicenseGrant extends UniverLicenseCredentials {
  /** Unix seconds when the License stops being valid. */
  readonly notAfter: number;
  /** Unix seconds from which another refresh can return a renewed License. */
  readonly refreshAfter: number;
}

export interface DerivativeLicenseEnrollment extends DerivativeLicenseGrant {
  readonly installId: string;
  readonly installToken: string;
}

/** A rejection or transport failure from the derivative License service. */
export class DerivativeLicenseError extends Error {
  readonly code: string;
  readonly status: number | undefined;

  constructor(
    code: string,
    message: string,
    options: { readonly cause?: unknown; readonly status?: number } = {}
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause }
    );
    this.name = "DerivativeLicenseError";
    this.code = code;
    this.status = options.status;
  }
}

export interface DerivativeLicenseClientOptions {
  readonly baseUrl: string;
  readonly featureId?: string;
  readonly timeoutMs?: number;
  readonly now?: () => number;
  readonly fetch?: typeof fetch;
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new TypeError("Derivative License request contains an unsupported value");
  }
  return serialized;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Generate the per-installation ES256 key pair used for proof of possession. */
export function createDerivativeInstallKey(): DerivativeInstallKey {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  return {
    alg: "ES256",
    privateKeyJwk: privateKey.export({ format: "jwk" }),
    publicKeyJwk: publicKey.export({ format: "jwk" }),
  };
}

/** Restore an install key persisted in the state file and derive its public JWK. */
export function restoreDerivativeInstallKey(
  privateKeyJwk: JsonWebKey
): DerivativeInstallKey {
  const privateKey = createPrivateKey({ key: privateKeyJwk, format: "jwk" });
  const publicKey = createPublicKey(privateKey);
  return {
    alg: "ES256",
    privateKeyJwk,
    publicKeyJwk: publicKey.export({ format: "jwk" }),
  };
}

export function derivativeProofMessage(input: {
  readonly path: string;
  readonly installId: string;
  readonly timestamp: number;
  readonly nonce: string;
  readonly canonicalBody: string;
}): string {
  return [
    "POST",
    input.path,
    input.installId,
    String(input.timestamp),
    input.nonce,
    sha256Hex(input.canonicalBody),
  ].join("\n");
}

export function signDerivativeProofMessage(
  installKey: DerivativeInstallKey,
  message: string
): string {
  const privateKey = createPrivateKey({
    key: installKey.privateKeyJwk,
    format: "jwk",
  });
  return sign("sha256", Buffer.from(message), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

export class DerivativeLicenseClient {
  readonly #baseUrl: string;
  readonly #featureId: string | undefined;
  readonly #timeoutMs: number;
  readonly #now: () => number;
  readonly #fetch: typeof fetch;

  constructor(options: DerivativeLicenseClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/u, "");
    this.#featureId = options.featureId;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#now = options.now ?? Date.now;
    this.#fetch = options.fetch ?? fetch;
  }

  async enroll(input: {
    readonly manifest: string;
    readonly installKey: DerivativeInstallKey;
  }): Promise<DerivativeLicenseEnrollment> {
    const installPublicKey = {
      alg: input.installKey.alg,
      jwk: input.installKey.publicKeyJwk,
    };
    const canonicalBody = canonicalJson({
      manifest: input.manifest,
      installPublicKey,
    });
    const proof = this.#proof(
      DERIVATIVE_LICENSE_ENROLL_PATH,
      "",
      canonicalBody,
      input.installKey
    );
    const response = await this.#post(DERIVATIVE_LICENSE_ENROLL_PATH, {
      manifest: input.manifest,
      installPublicKey,
      proof,
    });
    return {
      installId: requireString(response.installId, "installId"),
      installToken: requireString(response.installToken, "installToken"),
      license: requireString(response.license, "license"),
      licenseKey: requireString(response.licenseKey, "licenseKey"),
      notAfter: requireUnixSeconds(response.notAfter, "notAfter"),
      refreshAfter: requireUnixSeconds(response.refreshAfter, "refreshAfter"),
    };
  }

  async refresh(input: {
    readonly installId: string;
    readonly installToken: string;
    readonly installKey: DerivativeInstallKey;
  }): Promise<DerivativeLicenseGrant> {
    const canonicalBody = canonicalJson({ installId: input.installId });
    const proof = this.#proof(
      DERIVATIVE_LICENSE_REFRESH_PATH,
      input.installId,
      canonicalBody,
      input.installKey
    );
    const response = await this.#post(
      DERIVATIVE_LICENSE_REFRESH_PATH,
      { installId: input.installId, proof },
      { Authorization: `Bearer ${input.installToken}` }
    );
    return {
      license: requireString(response.license, "license"),
      licenseKey: requireString(response.licenseKey, "licenseKey"),
      notAfter: requireUnixSeconds(response.notAfter, "notAfter"),
      refreshAfter: requireUnixSeconds(response.refreshAfter, "refreshAfter"),
    };
  }

  #proof(
    path: string,
    installId: string,
    canonicalBody: string,
    installKey: DerivativeInstallKey
  ): { readonly timestamp: number; readonly nonce: string; readonly signature: string } {
    const timestamp = Math.floor(this.#now() / 1000);
    const nonce = randomBytes(16).toString("base64url");
    const signature = signDerivativeProofMessage(
      installKey,
      derivativeProofMessage({
        path,
        installId,
        timestamp,
        nonce,
        canonicalBody,
      })
    );
    return { timestamp, nonce, signature };
  }

  async #post(
    path: string,
    payload: unknown,
    extraHeaders: Readonly<Record<string, string>> = {}
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...extraHeaders,
    };
    if (this.#featureId) headers["x-feature-id"] = this.#featureId;
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      throw new DerivativeLicenseError(
        "NETWORK_ERROR",
        "Univer derivative License request failed",
        { cause: error }
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch (error) {
      if (response.ok) {
        throw new DerivativeLicenseError(
          "INVALID_RESPONSE",
          "Univer derivative License service returned a non-JSON response",
          { cause: error, status: response.status }
        );
      }
      throw new DerivativeLicenseError(
        `HTTP_${response.status}`,
        `Univer derivative License service returned HTTP ${response.status}`,
        { status: response.status }
      );
    }
    const failure = apiFailure(body);
    if (!response.ok) {
      throw new DerivativeLicenseError(
        failure?.code ?? `HTTP_${response.status}`,
        failure?.message ?? `Univer derivative License service returned HTTP ${response.status}`,
        { status: response.status }
      );
    }
    if (failure !== null) {
      throw new DerivativeLicenseError(failure.code, failure.message, {
        status: response.status,
      });
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new DerivativeLicenseError(
        "INVALID_RESPONSE",
        "Univer derivative License service returned an unexpected response",
        { status: response.status }
      );
    }
    return body as Record<string, unknown>;
  }
}

function apiFailure(
  body: unknown
): { readonly code: string; readonly message: string } | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const error = (body as { readonly error?: unknown }).error;
  if (error === null || error === undefined) return null;
  if (typeof error !== "object" || Array.isArray(error)) return null;
  const record = error as { readonly code?: unknown; readonly message?: unknown };
  const message =
    typeof record.message === "string"
      ? record.message
      : record.message === undefined
        ? ""
        : String(record.message);
  const codeIsOk =
    record.code === undefined ||
    record.code === null ||
    record.code === 0 ||
    record.code === 1 ||
    record.code === "0" ||
    record.code === "1" ||
    record.code === "OK" ||
    record.code === "UNDEFINED";
  const messageIsOk =
    message === "" || message === "success" || message === "OK";
  if (codeIsOk && messageIsOk) return null;
  const code =
    !messageIsOk
      ? message
      : typeof record.code === "string" && record.code !== ""
        ? record.code
        : "UNKNOWN_ERROR";
  return { code, message: messageIsOk ? code : message };
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DerivativeLicenseError(
      "INVALID_RESPONSE",
      `Univer derivative License response is missing ${field}`
    );
  }
  return value;
}

function requireUnixSeconds(value: unknown, field: string): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/u.test(value)
        ? Number(value)
        : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new DerivativeLicenseError(
      "INVALID_RESPONSE",
      `Univer derivative License response is missing ${field}`
    );
  }
  return parsed;
}
