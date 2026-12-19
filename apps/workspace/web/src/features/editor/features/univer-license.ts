import { UNIVER_LICENSE } from "./license";

const RUNTIME_LICENSE_TTL_MS = 5 * 60_000;

let runtimeLicense: string | undefined;
let runtimeLicenseLoadedAt = 0;
let loading: Promise<string> | undefined;

function currentRuntimeLicense(): string | undefined {
  if (runtimeLicense === undefined) return undefined;
  return Date.now() - runtimeLicenseLoadedAt < RUNTIME_LICENSE_TTL_MS
    ? runtimeLicense
    : undefined;
}

export function resolveUniverLicense(
  configuredLicense = import.meta.env.VITE_UNIVER_LICENSE
): string {
  return configuredLicense?.trim() || currentRuntimeLicense() || UNIVER_LICENSE;
}

/** Load the server's current runtime License, falling back to the bundled copy. */
export async function loadUniverLicense(
  configuredLicense = import.meta.env.VITE_UNIVER_LICENSE,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const configured = configuredLicense?.trim();
  if (configured) return configured;
  const cached = currentRuntimeLicense();
  if (cached) return cached;
  loading ??= fetchImpl("/api/univer-license", {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  })
    .then(async (response) => {
      if (!response.ok) return UNIVER_LICENSE;
      const body = (await response.json()) as { readonly license?: unknown };
      if (typeof body.license === "string" && body.license.trim() !== "") {
        runtimeLicense = body.license;
        runtimeLicenseLoadedAt = Date.now();
      }
      return runtimeLicense ?? UNIVER_LICENSE;
    })
    .catch(() => UNIVER_LICENSE)
    .finally(() => {
      loading = undefined;
    });
  return loading;
}
