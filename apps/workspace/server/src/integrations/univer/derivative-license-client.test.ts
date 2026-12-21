import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  canonicalJson,
  createDerivativeInstallKey,
  DERIVATIVE_LICENSE_ENROLL_PATH,
  DERIVATIVE_LICENSE_REFRESH_PATH,
  DerivativeLicenseClient,
  DerivativeLicenseError,
  derivativeProofMessage,
} from "./derivative-license-client.js";

function verifyEnrollProof(body: Record<string, unknown>, signature: string): boolean {
  const installKey = body.installPublicKey as {
    readonly alg: string;
    readonly jwk: Record<string, unknown>;
  };
  const proof = body.proof as {
    readonly timestamp: number;
    readonly nonce: string;
  };
  const canonicalBody = canonicalJson({
    manifest: body.manifest,
    installPublicKey: installKey,
  });
  const message = derivativeProofMessage({
    path: DERIVATIVE_LICENSE_ENROLL_PATH,
    installId: "",
    timestamp: proof.timestamp,
    nonce: proof.nonce,
    canonicalBody,
  });
  return verify(
    "sha256",
    Buffer.from(message),
    {
      key: createPublicKey({ key: installKey.jwk, format: "jwk" }),
      dsaEncoding: "ieee-p1363",
    },
    Buffer.from(signature, "base64url")
  );
}

const installPublicKeys = new Map<string, Record<string, unknown>>();

function verifyRefreshProof(body: Record<string, unknown>, signature: string): boolean {
  const proof = body.proof as {
    readonly timestamp: number;
    readonly nonce: string;
  };
  const canonicalBody = canonicalJson({ installId: body.installId });
  const message = derivativeProofMessage({
    path: DERIVATIVE_LICENSE_REFRESH_PATH,
    installId: String(body.installId),
    timestamp: proof.timestamp,
    nonce: proof.nonce,
    canonicalBody,
  });
  const publicKeyJwk = installPublicKeys.get(String(body.installId));
  if (!publicKeyJwk) return false;
  return verify(
    "sha256",
    Buffer.from(message),
    {
      key: createPublicKey({ key: publicKeyJwk, format: "jwk" }),
      dsaEncoding: "ieee-p1363",
    },
    Buffer.from(signature, "base64url")
  );
}
describe("derivative License client", () => {
  it("canonicalizes request bodies with sorted keys", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[2,1]},"b":1}'
    );
  });

  it("enrolls with a verifiable proof and parses string-encoded int64 times", async () => {
    const requests: { readonly url: string; readonly body: Record<string, unknown> }[] = [];
    const client = new DerivativeLicenseClient({
      baseUrl: "http://license.test/",
      now: () => 1_800_000_000_000,
      fetch: async (input, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        requests.push({ url: String(input), body });
        const proof = body.proof as { readonly signature: string };
        if (!verifyEnrollProof(body, proof.signature)) {
          return Response.json(
            { error: { code: "UNAUTHENTICATED", message: "INSTALL_UNAUTHENTICATED" } },
            { status: 200 }
          );
        }
        return Response.json({
          error: { code: "OK", message: "success" },
          installId: "install-1",
          installToken: "token-1",
          license: "license-1",
          licenseKey: "license-key-1",
          notAfter: "1800003600",
          refreshAfter: "1800000600",
        });
      },
    });

    const result = await client.enroll({
      manifest: "manifest.jws",
      installKey: createDerivativeInstallKey(),
    });
    expect(result).toEqual({
      installId: "install-1",
      installToken: "token-1",
      license: "license-1",
      licenseKey: "license-key-1",
      notAfter: 1_800_003_600,
      refreshAfter: 1_800_000_600,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe(
      `http://license.test${DERIVATIVE_LICENSE_ENROLL_PATH}`
    );
  });

  it("refreshes with the install token and raises the machine error code", async () => {
    const installKey = createDerivativeInstallKey();
    installPublicKeys.set("install-1", installKey.publicKeyJwk);
    const client = new DerivativeLicenseClient({
      baseUrl: "http://license.test",
      featureId: "workspace",
      now: () => 1_800_000_000_000,
      fetch: async (input, init) => {
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer token-1"
        );
        expect(new Headers(init?.headers).get("x-feature-id")).toBe("workspace");
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(String(input)).toBe(
          `http://license.test${DERIVATIVE_LICENSE_REFRESH_PATH}`
        );
        const proof = body.proof as { readonly signature: string };
        expect(verifyRefreshProof(body, proof.signature)).toBe(true);
        return Response.json({
          error: { code: "OK", message: "success" },
          license: "license-2",
          licenseKey: "license-key-2",
          notAfter: 1_800_003_600,
          refreshAfter: 1_800_000_600,
        });
      },
    });

    await expect(
      client.refresh({
        installId: "install-1",
        installToken: "token-1",
        installKey,
      })
    ).resolves.toEqual({
      license: "license-2",
      licenseKey: "license-key-2",
      notAfter: 1_800_003_600,
      refreshAfter: 1_800_000_600,
    });

    const failing = new DerivativeLicenseClient({
      baseUrl: "http://license.test",
      fetch: async () =>
        Response.json({
          error: { code: "ISSUANCE_UNAVAILABLE", message: "PRODUCT_DISABLED" },
        }),
    });
    await expect(
      failing.refresh({
        installId: "install-1",
        installToken: "token-1",
        installKey,
      })
    ).rejects.toMatchObject({
      name: "DerivativeLicenseError",
      code: "PRODUCT_DISABLED",
    } satisfies Partial<DerivativeLicenseError>);
  });

  it("reports non-JSON responses without leaking the response body", async () => {
    const client = new DerivativeLicenseClient({
      baseUrl: "http://license.test",
      fetch: async () => new Response("secret license body", { status: 503 }),
    });
    await expect(
      client.enroll({
        manifest: "manifest.jws",
        installKey: createDerivativeInstallKey(),
      })
    ).rejects.toMatchObject({
      code: "HTTP_503",
      message: "Univer derivative License service returned HTTP 503",
    });
  });
});
