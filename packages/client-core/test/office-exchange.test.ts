import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceHttp, WorkspaceUnitExchangeFeature } from "../src/index.js";

const ORIGIN = "https://workspace.test";
let directory: string | undefined;

afterEach(async () => {
  if (directory !== undefined) {
    await rm(directory, { force: true, recursive: true });
    directory = undefined;
  }
});

function worktreeUnitJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    activationState: "notApplicable",
    change: "added",
    draftHeadRevision: 1,
    fileState: null,
    freshness: null,
    mergeResult: "pending",
    name: "Imported",
    nodeId: "node-1",
    resourceId: "res-1",
    source: "worktree",
    target: { parentNodeId: null, spaceId: "space-1" },
    unitId: "unit-1",
    unitType: "sheet",
    ...overrides,
  };
}

describe("WorkspaceUnitExchangeFeature (server-backed)", () => {
  it("uploads multipart file bytes to the Worktree office-import route", async () => {
    directory = await mkdtemp(join(tmpdir(), "workspace-office-exchange-"));
    const sourcePath = join(directory, "budget.xlsx");
    await writeFile(sourcePath, new Uint8Array([80, 75, 3, 4]));

    const calls: Array<{ url: string; method: string; headers: Headers; formData: FormData }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      calls.push({
        url: request.url,
        method: request.method,
        headers: request.headers,
        formData: await request.formData(),
      });
      return new Response(
        JSON.stringify({ unit: worktreeUnitJson({ name: "Q1 Budget", target: { parentNodeId: "folder-1", spaceId: "space-1" } }) }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    };
    const http = new WorkspaceHttp({ cookie: "sid=ok", fetcher, origin: ORIGIN, role: "client" });
    const onCreateUnit = vi.fn();
    const feature = new WorkspaceUnitExchangeFeature({
      authenticatedHttp: async () => http,
      onCreateUnit,
    });

    const result = await feature.importFile({
      idempotencyKey: "import-key-1234567890",
      name: "Q1 Budget",
      parentNodeId: "folder-1",
      sourcePath,
      spaceId: "space-1",
      worktreeId: "wt-1",
    });

    expect(onCreateUnit).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      committed: true,
      name: "Q1 Budget",
      nodeId: "node-1",
      resourceId: "res-1",
      sourcePath,
      type: "sheet",
      unitId: "unit-1",
      worktreeId: "wt-1",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe(
      `${ORIGIN}/api/worktrees/wt-1/office-import?spaceId=space-1&parentNodeId=folder-1&name=Q1+Budget`,
    );
    expect(calls[0]?.headers.get("idempotency-key")).toBe("import-key-1234567890");
    const file = calls[0]?.formData.get("file");
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe("budget.xlsx");
    expect(new Uint8Array(await (file as File).arrayBuffer())).toEqual(new Uint8Array([80, 75, 3, 4]));
  });

  it("supports importing .xlsm, .csv, .tsv, .docx, and Slide aliases", async () => {
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const unitType = url.searchParams.get("unitType") ?? (url.pathname.includes("slide") ? "slide" : "sheet");
      const form = await new Request(input, init).formData();
      const name = (form.get("file") as File).name;
      const inferred = name.endsWith(".docx")
        ? "doc"
        : name.endsWith(".pptm")
          ? "slide"
          : unitType;
      return new Response(
        JSON.stringify({ unit: worktreeUnitJson({ name, unitType: inferred }) }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    };
    const http = new WorkspaceHttp({ cookie: "sid=ok", fetcher, origin: ORIGIN, role: "client" });
    const feature = new WorkspaceUnitExchangeFeature(async () => http);

    for (const [fileName, expectedType, explicit] of [
      ["macro.xlsm", "sheet", undefined],
      ["data.csv", "base", "base"],
      ["report.docx", "doc", undefined],
      ["deck.pptm", "slide", undefined],
    ] as const) {
      const result = await feature.importBuffer({
        bytes: new Uint8Array([1, 2, 3]),
        fileName,
        spaceId: "space-1",
        ...(explicit === undefined ? {} : { type: explicit }),
        worktreeId: "wt-1",
      });
      expect(result.type).toBe(expectedType);
    }
  });

  it("rejects incompatible import extensions before sending a network request", async () => {
    const fetcher = vi.fn();
    const http = new WorkspaceHttp({ cookie: "sid=ok", fetcher, origin: ORIGIN, role: "client" });
    const feature = new WorkspaceUnitExchangeFeature(async () => http);

    await expect(
      feature.importBuffer({
        bytes: new Uint8Array([1]),
        fileName: "notes.txt",
        spaceId: "space-1",
        worktreeId: "wt-1",
      }),
    ).rejects.toMatchObject({ code: "workspace-exchange-import-format-unsupported" });
    await expect(
      feature.importBuffer({
        bytes: new Uint8Array([1]),
        fileName: "report.docx",
        spaceId: "space-1",
        type: "sheet",
        worktreeId: "wt-1",
      }),
    ).rejects.toMatchObject({ code: "workspace-exchange-import-format-unsupported" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("downloads exported Office bytes from the Worktree export route and writes them to disk", async () => {
    directory = await mkdtemp(join(tmpdir(), "workspace-office-exchange-"));
    const outputPath = join(directory, "exported.xlsx");
    const payload = new Uint8Array([80, 75, 5, 6]);
    const requested: string[] = [];

    const fetcher: typeof fetch = async (input) => {
      requested.push(String(input));
      return new Response(payload, {
        status: 200,
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "x-univer-unit-type": "sheet",
        },
      });
    };
    const http = new WorkspaceHttp({ cookie: "sid=ok", fetcher, origin: ORIGIN, role: "client" });
    const feature = new WorkspaceUnitExchangeFeature(async () => http);

    const result = await feature.exportFile({
      outputPath,
      unitId: "unit-1",
      worktreeId: "wt-1",
    });

    expect(requested).toEqual([`${ORIGIN}/api/worktrees/wt-1/units/unit-1/export?format=xlsx`]);
    expect(result).toEqual({
      outputPath,
      type: "sheet",
      unitId: "unit-1",
      worktreeId: "wt-1",
    });
    expect(new Uint8Array(await readFile(outputPath))).toEqual(payload);
  });

  it("rejects unsupported export extensions before sending a network request", async () => {
    const fetcher = vi.fn();
    const http = new WorkspaceHttp({ cookie: "sid=ok", fetcher, origin: ORIGIN, role: "client" });
    const feature = new WorkspaceUnitExchangeFeature(async () => http);

    await expect(
      feature.exportFile({
        outputPath: "/tmp/out.pdf",
        unitId: "unit-1",
        worktreeId: "wt-1",
      }),
    ).rejects.toMatchObject({ code: "workspace-exchange-export-format-unsupported" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
