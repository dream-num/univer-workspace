import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { workspaceUniverLicenseCachePath } from "../src/config.js";
import { UNIVER_LICENSE } from "../src/license.js";
import { createWorkspaceUniverLicenseSource } from "../src/univer-license.js";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

async function cliHome(): Promise<{ readonly env: NodeJS.ProcessEnv }> {
  const directory = await mkdtemp(join(tmpdir(), "uvw-univer-license-"));
  directories.push(directory);
  return { env: { HOME: directory } };
}

describe("Workspace CLI Univer runtime license source", () => {
  it("uses an explicit environment license without contacting Workspace", async () => {
    const { env } = await cliHome();
    const fetcher = vi.fn();
    const source = createWorkspaceUniverLicenseSource({
      env: { ...env, UNIVER_LICENSE: "custom-license" },
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(source.load("https://workspace.test")).resolves.toBe(
      "custom-license",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("caches each origin separately and falls back to the bundled license offline", async () => {
    const { env } = await cliHome();
    const fetcher = vi.fn(
      async (input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) => {
        expect(String(input)).toBe("https://workspace.test/api/univer-license");
        return Response.json({ license: "workspace-license" });
      },
    );
    const source = createWorkspaceUniverLicenseSource({
      env,
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(source.load("https://workspace.test/")).resolves.toBe(
      "workspace-license",
    );
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
    });
    const cachePath = workspaceUniverLicenseCachePath(
      env,
      "https://workspace.test",
    );
    expect((await stat(cachePath)).mode & 0o777).toBe(0o600);

    const cachedFetcher = vi.fn();
    const cached = createWorkspaceUniverLicenseSource({
      env,
      fetcher: cachedFetcher as unknown as typeof fetch,
    });
    await expect(cached.load("https://workspace.test")).resolves.toBe(
      "workspace-license",
    );
    expect(cachedFetcher).not.toHaveBeenCalled();

    const otherFetcher = vi.fn(async () => new Response("unavailable", { status: 503 }));
    const other = createWorkspaceUniverLicenseSource({
      env,
      fetcher: otherFetcher as unknown as typeof fetch,
    });
    await expect(other.load("https://other.test")).resolves.toBe(UNIVER_LICENSE);
    expect(otherFetcher).toHaveBeenCalledOnce();
  });

  it("keeps an expired cache as the offline fallback and refreshes it", async () => {
    const { env } = await cliHome();
    let now = 1_000_000;
    const initial = vi.fn(async () => Response.json({ license: "first" }));
    const source = createWorkspaceUniverLicenseSource({
      env,
      fetcher: initial as unknown as typeof fetch,
      now: () => now,
    });
    await expect(source.load("https://workspace.test")).resolves.toBe("first");

    now += 5 * 60_000 + 1;
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    const stale = createWorkspaceUniverLicenseSource({
      env,
      fetcher: offline as unknown as typeof fetch,
      now: () => now,
    });
    await expect(stale.load("https://workspace.test")).resolves.toBe("first");

    const refreshedFetch = vi.fn(async () => Response.json({ license: "second" }));
    const refreshed = createWorkspaceUniverLicenseSource({
      env,
      fetcher: refreshedFetch as unknown as typeof fetch,
      now: () => now,
    });
    await expect(refreshed.load("https://workspace.test")).resolves.toBe("second");
    expect(refreshedFetch).toHaveBeenCalledOnce();

    const cachedFetch = vi.fn();
    const cached = createWorkspaceUniverLicenseSource({
      env,
      fetcher: cachedFetch as unknown as typeof fetch,
      now: () => now,
    });
    await expect(cached.load("https://workspace.test")).resolves.toBe("second");
    expect(cachedFetch).not.toHaveBeenCalled();
  });

  it("falls back to the bundled license when the endpoint has no usable license", async () => {
    const { env } = await cliHome();
    const fetcher = vi.fn(async () => Response.json({ license: "  " }));
    const source = createWorkspaceUniverLicenseSource({
      env,
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(source.load("https://workspace.test")).resolves.toBe(
      UNIVER_LICENSE,
    );
  });
});
