import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UNIVER_LICENSE } from "../src/executor/license.js";
import {
  createBundledUniverLicenseSource,
  createWorkspaceUniverLicenseSource,
  type WorkspaceUniverLicenseSource,
} from "../src/executor/univer-license-source.js";

const logger = pino({ level: "silent" });
const origin = "http://workspace.test:3000";
const open: WorkspaceUniverLicenseSource[] = [];

afterEach(() => {
  for (const source of open.splice(0)) source.close();
});

function workspaceSource(
  fetcher: ReturnType<typeof vi.fn>,
  configured?: string,
): WorkspaceUniverLicenseSource {
  const source = createWorkspaceUniverLicenseSource({
    transportOrigin: origin,
    logger,
    fetch: fetcher as unknown as typeof fetch,
    ...(configured === undefined ? {} : { configured }),
  });
  open.push(source);
  return source;
}

describe("Univer License sources", () => {
  it("uses an explicit license without contacting Workspace", async () => {
    expect(createBundledUniverLicenseSource(undefined).current()).toBe(UNIVER_LICENSE);
    expect(createBundledUniverLicenseSource("configured").current()).toBe("configured");
    const fetcher = vi.fn();
    const source = workspaceSource(fetcher, "configured");
    await source.initialize();
    expect(fetcher).not.toHaveBeenCalled();
    expect(source.current()).toBe("configured");
  });

  it("reads the Workspace Browser license endpoint and keeps the bundled fallback", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error("Workspace is down"))
      .mockResolvedValueOnce(Response.json({ license: "workspace-license" }));
    const source = workspaceSource(fetcher);
    expect(source.current()).toBe(UNIVER_LICENSE);
    await source.initialize();
    expect(source.current()).toBe(UNIVER_LICENSE);
    await source.refresh();
    expect(source.current()).toBe("workspace-license");
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(`${origin}/api/univer-license`);
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
    });
  });

  it("keeps the last license when a response is rejected or has no license", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ license: "first" }))
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(Response.json({ license: "  " }))
      .mockResolvedValueOnce(Response.json({ other: "value" }))
      .mockResolvedValueOnce(Response.json({ license: "second" }));
    const source = workspaceSource(fetcher);
    await source.initialize();
    expect(source.current()).toBe("first");
    await source.refresh();
    expect(source.current()).toBe("first");
    await source.refresh();
    expect(source.current()).toBe("first");
    await source.refresh();
    expect(source.current()).toBe("first");
    await source.refresh();
    expect(source.current()).toBe("second");
  });
});
