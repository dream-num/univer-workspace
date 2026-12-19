import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DERIVATIVE_LICENSE_ENROLL_PATH,
  DERIVATIVE_LICENSE_REFRESH_PATH,
  sha256Hex,
} from "./derivative-license-client.js";
import {
  createUniverLicenseProvider,
  parseManifestText,
  type UniverDerivativeLicenseConfig,
} from "./univer-license-provider.js";

const INITIAL = { license: "bundled", licenseKey: "bundled-key" };
const NOW_MS = 1_800_000_000_000;
const NOW_SEC = NOW_MS / 1000;

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  );
});

async function fixture(manifest = "manifest.jws") {
  const directory = await mkdtemp(join(tmpdir(), "univer-license-"));
  directories.push(directory);
  const manifestFile = join(directory, "derivative-manifest.txt");
  const stateFile = join(directory, "state", "univer-license-install.json");
  await writeFile(manifestFile, `${manifest}\n`);
  const derivative: UniverDerivativeLicenseConfig = {
    baseUrl: "http://license.test",
    manifestFile,
    stateFile,
  };
  return { directory, manifestFile, stateFile, derivative };
}

type FetchCall = {
  readonly url: string;
  readonly authorization: string | null;
};

function licenseServer(options: {
  readonly calls: FetchCall[];
  readonly refresh?: "ok" | "fail" | "unauthenticated";
  readonly notAfter?: number;
  readonly refreshAfter?: number;
}) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    options.calls.push({
      url,
      authorization: headers.get("authorization"),
    });
    if (url.endsWith(DERIVATIVE_LICENSE_ENROLL_PATH)) {
      return Response.json({
        error: { code: "OK", message: "success" },
        installId: "install-1",
        installToken: "token-1",
        license: "license-1",
        licenseKey: "key-1",
        notAfter: options.notAfter ?? NOW_SEC + 300,
        refreshAfter: options.refreshAfter ?? NOW_SEC + 30,
      });
    }
    if (url.endsWith(DERIVATIVE_LICENSE_REFRESH_PATH)) {
      if (options.refresh === "unauthenticated") {
        return Response.json({
          error: { code: "UNAUTHORIZED", message: "INSTALL_UNAUTHENTICATED" },
        });
      }
      if (options.refresh === "fail") {
        return Response.json({
          error: { code: "UNAVAILABLE", message: "ISSUANCE_UNAVAILABLE" },
        });
      }
      return Response.json({
        error: { code: "OK", message: "success" },
        license: "license-2",
        licenseKey: "key-1",
        notAfter: NOW_SEC + 300,
        refreshAfter: NOW_SEC + 60,
      });
    }
    throw new Error(`unexpected URL ${url}`);
  }) as typeof fetch;
}

describe("Univer License provider", () => {
  it("enrolls, persists install credentials, and refreshes after refreshAfter", async () => {
    const { stateFile, derivative } = await fixture();
    const calls: FetchCall[] = [];
    let now = NOW_MS;
    const listenerLicenses: string[] = [];
    const provider = createUniverLicenseProvider({
      credentials: INITIAL,
      derivative,
      now: () => now,
      fetch: licenseServer({ calls }),
    });
    provider.subscribe((credentials) => listenerLicenses.push(credentials.license));
    await provider.initialize();
    await provider.refreshNow();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      `http://license.test${DERIVATIVE_LICENSE_ENROLL_PATH}`
    );
    expect(provider.current()).toEqual({ license: "license-1", licenseKey: "key-1" });
    expect(listenerLicenses).toEqual(["license-1"]);
    const firstState = JSON.parse(await readFile(stateFile, "utf8")) as Record<
      string,
      unknown
    >;
    expect(firstState).toMatchObject({
      version: 1,
      manifestDigest: sha256Hex("manifest.jws"),
      installId: "install-1",
      installToken: "token-1",
      license: "license-1",
      licenseKey: "key-1",
      notAfter: NOW_SEC + 300,
      refreshAfter: NOW_SEC + 30,
    });
    expect((await stat(stateFile)).mode & 0o777).toBe(0o600);

    now += 31_000;
    await provider.refreshNow();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe(
      `http://license.test${DERIVATIVE_LICENSE_REFRESH_PATH}`
    );
    expect(calls[1]!.authorization).toBe("Bearer token-1");
    expect(provider.current()).toEqual({ license: "license-2", licenseKey: "key-1" });
    const secondState = JSON.parse(await readFile(stateFile, "utf8")) as Record<
      string,
      unknown
    >;
    expect(secondState).toMatchObject({
      installId: "install-1",
      installToken: "token-1",
      license: "license-2",
      licenseKey: "key-1",
      refreshAfter: NOW_SEC + 60,
    });
    expect(secondState.installPrivateKey).toEqual(firstState.installPrivateKey);
    await provider.dispose();
  });

  it("keeps the cached License when refresh fails and re-enrolls when the manifest changes", async () => {
    const { manifestFile, stateFile, derivative } = await fixture();
    const calls: FetchCall[] = [];
    let now = NOW_MS;
    const first = createUniverLicenseProvider({
      credentials: INITIAL,
      derivative,
      now: () => now,
      fetch: licenseServer({ calls }),
    });
    await first.initialize();
    await first.refreshNow();
    await first.dispose();

    now += 31_000;
    let failed = createUniverLicenseProvider({
      credentials: INITIAL,
      derivative,
      now: () => now,
      fetch: licenseServer({ calls, refresh: "fail" }),
    });
    await failed.initialize();
    await failed.refreshNow();
    expect(failed.current()).toEqual({ license: "license-1", licenseKey: "key-1" });
    expect(calls.at(-1)!.url).toBe(
      `http://license.test${DERIVATIVE_LICENSE_REFRESH_PATH}`
    );
    await failed.dispose();

    await writeFile(manifestFile, "manifest-2.jws\n");
    const callsAfterManifest = calls.length;
    now = NOW_MS;
    let changed = createUniverLicenseProvider({
      credentials: INITIAL,
      derivative,
      now: () => now,
      fetch: licenseServer({ calls }),
    });
    await changed.initialize();
    await changed.refreshNow();
    expect(changed.current()).toEqual({ license: "license-1", licenseKey: "key-1" });
    expect(calls.slice(callsAfterManifest)).toHaveLength(1);
    expect(calls.at(-1)!.url).toBe(
      `http://license.test${DERIVATIVE_LICENSE_ENROLL_PATH}`
    );
    const state = JSON.parse(await readFile(stateFile, "utf8")) as Record<
      string,
      unknown
    >;
    expect(state.manifestDigest).toBe(sha256Hex("manifest-2.jws"));
    await changed.dispose();
  });

  it("ignores a missing or comment-only manifest", async () => {
    const { derivative } = await fixture("# comment only\n\n");
    const calls: FetchCall[] = [];
    const provider = createUniverLicenseProvider({
      credentials: INITIAL,
      derivative,
      now: () => NOW_MS,
      fetch: licenseServer({ calls }),
    });
    await provider.initialize();
    await provider.refreshNow();
    expect(calls).toHaveLength(0);
    expect(provider.current()).toEqual(INITIAL);
    await provider.dispose();
  });

  it("keeps retrying refresh instead of re-enrolling an unauthenticated installation", async () => {
    const { derivative } = await fixture();
    const calls: FetchCall[] = [];
    let now = NOW_MS;
    const first = createUniverLicenseProvider({
      credentials: INITIAL,
      derivative,
      now: () => now,
      fetch: licenseServer({ calls }),
    });
    await first.initialize();
    await first.refreshNow();
    await first.dispose();

    now += 31_000;
    const afterEnrollment = calls.length;
    const revoked = createUniverLicenseProvider({
      credentials: INITIAL,
      derivative,
      now: () => now,
      fetch: licenseServer({ calls, refresh: "unauthenticated" }),
    });
    await revoked.initialize();
    await revoked.refreshNow();
    await revoked.refreshNow();
    expect(revoked.current()).toEqual({
      license: "license-1",
      licenseKey: "key-1",
    });
    expect(
      calls.slice(afterEnrollment).map((call) => call.url)
    ).toEqual([
      `http://license.test${DERIVATIVE_LICENSE_REFRESH_PATH}`,
      `http://license.test${DERIVATIVE_LICENSE_REFRESH_PATH}`,
    ]);
    await revoked.dispose();
  });

  it("caps long refresh windows instead of arming an overflowing timer", async () => {
    const { derivative } = await fixture();
    const calls: FetchCall[] = [];
    const refreshAfter = NOW_SEC + 60 * 24 * 60 * 60;
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    try {
      const provider = createUniverLicenseProvider({
        credentials: INITIAL,
        derivative,
        now: () => NOW_MS,
        fetch: licenseServer({
          calls,
          refreshAfter,
          notAfter: refreshAfter + 300,
        }),
      });
      await provider.initialize();
      await provider.refreshNow();
      expect(calls).toHaveLength(1);
      expect(setTimeoutSpy).toHaveBeenCalledWith(
        expect.any(Function),
        24 * 60 * 60 * 1000
      );
      await provider.dispose();
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it("parses a manifest from one line and ignores comments", () => {
    expect(parseManifestText("# comment\n\nheader.payload.signature\n")).toBe(
      "header.payload.signature"
    );
    expect(parseManifestText("# comment only\n")).toBeNull();
  });
});
