import { describe, expect, it, vi } from "vitest";

import { UNIVER_LICENSE } from "../../web/src/features/editor/features/license.js";

describe("Workspace runtime Univer license", () => {
  it("loads the server license when no build override is configured", async () => {
    vi.resetModules();
    const { loadUniverLicense, resolveUniverLicense } = await import(
      "../../web/src/features/editor/features/univer-license.js"
    );
    const fetchImpl = vi.fn(async () =>
      Response.json({ license: "runtime-license" })
    ) as unknown as typeof fetch;

    await expect(loadUniverLicense(undefined, fetchImpl)).resolves.toBe(
      "runtime-license"
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/univer-license",
      expect.objectContaining({ cache: "no-store" })
    );
    expect(resolveUniverLicense(undefined)).toBe("runtime-license");
  });

  it("falls back to the bundled license when the server cannot provide one", async () => {
    vi.resetModules();
    const { loadUniverLicense } = await import(
      "../../web/src/features/editor/features/univer-license.js"
    );
    const fetchImpl = vi.fn(async () => new Response("unavailable", {
      status: 503,
    })) as unknown as typeof fetch;

    await expect(loadUniverLicense(undefined, fetchImpl)).resolves.toBe(
      UNIVER_LICENSE
    );

    const rejecting = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(loadUniverLicense(undefined, rejecting)).resolves.toBe(
      UNIVER_LICENSE
    );
  });

  it("keeps the build-time license override ahead of the server", async () => {
    vi.resetModules();
    const { loadUniverLicense } = await import(
      "../../web/src/features/editor/features/univer-license.js"
    );
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(
      loadUniverLicense(" configured-license ", fetchImpl)
    ).resolves.toBe("configured-license");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
