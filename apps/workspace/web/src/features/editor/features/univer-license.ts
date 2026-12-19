import { UNIVER_LICENSE } from "./license";

let runtimeLicense: string | undefined;
let loading: Promise<string> | undefined;

export function resolveUniverLicense(
  configuredLicense = import.meta.env.VITE_UNIVER_LICENSE
): string {
  return configuredLicense?.trim() || runtimeLicense || UNIVER_LICENSE;
}

/** Load the server's current runtime License, falling back to the bundled copy. */
export async function loadUniverLicense(
  configuredLicense = import.meta.env.VITE_UNIVER_LICENSE,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const configured = configuredLicense?.trim();
  if (configured) return configured;
  if (runtimeLicense) return runtimeLicense;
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
      }
      return runtimeLicense ?? UNIVER_LICENSE;
    })
    .catch(() => UNIVER_LICENSE)
    .finally(() => {
      loading = undefined;
    });
  return loading;
}
