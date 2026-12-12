import { describe, expect, it, vi } from "vitest";
import {
  LocalExchangeError,
  assertCompatibleExport,
  exportOfficeFile,
  importTrunkOfficeFile,
  importWorktreeOfficeFile,
  inferExportFormat,
  inferImportUnitType,
} from "../src/provider/local-exchange.js";

describe("Workspace Office exchange helpers", () => {
  it("infers supported import types and rejects mismatches", () => {
    expect(inferImportUnitType("report.xlsx")).toBe("sheet");
    expect(inferImportUnitType("report.xlsm")).toBe("sheet");
    expect(inferImportUnitType("report.csv", "base")).toBe("base");
    expect(inferImportUnitType("deck.pptx")).toBe("slide");
    expect(inferImportUnitType("deck.potx")).toBe("slide");
    expect(() => inferImportUnitType("deck.pptx", "sheet")).toThrowError(LocalExchangeError);
    expect(() => inferImportUnitType("notes.txt")).toThrow(/Cannot import/);
  });

  it("checks export extensions and Unit type pairs before making HTTP requests", () => {
    expect(inferExportFormat("book.xlsx")).toBe("xlsx");
    expect(inferExportFormat("book.tsv")).toBe("tsv");
    expect(() => inferExportFormat("book.pdf")).toThrowError(LocalExchangeError);
    expect(() => assertCompatibleExport("doc", "xlsx")).toThrow(/Cannot export a doc/);
    expect(() => assertCompatibleExport("sheet", "docx")).toThrow(/Cannot export a sheet/);
  });

  it("uploads Office files to the Worktree office-import route with Idempotency-Key", async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      expect(path).toBe(
        "/api/worktrees/wt-1/office-import?spaceId=space-1&name=Budget&unitType=sheet&parentNodeId=folder-1",
      );
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("workspace-import-test-01");
      expect(init?.body).toBeInstanceOf(FormData);
      const file = (init?.body as FormData).get("file");
      expect(file).toBeInstanceOf(File);
      expect((file as File).name).toBe("source.xlsx");
      expect(new Uint8Array(await (file as File).arrayBuffer())).toEqual(
        new Uint8Array([1, 2, 3, 4]),
      );
      return Response.json({
        unit: {
          unitId: "server-unit-1",
          resourceId: "res-1",
          nodeId: "node-1",
          source: "worktree",
          name: "Budget",
          unitType: "sheet",
          target: { spaceId: "space-1", parentNodeId: "folder-1" },
          draftHeadRevision: 1,
          change: "added",
          mergeResult: "pending",
          activationState: "waitingForMerge",
        },
      });
    });

    const unit = await importWorktreeOfficeFile(
      { request },
      {
        worktreeId: "wt-1",
        spaceId: "space-1",
        parentNodeId: "folder-1",
        name: "Budget",
        fileName: "/tmp/source.xlsx",
        bytes: new Uint8Array([1, 2, 3, 4]),
        idempotencyKey: "workspace-import-test-01",
      },
    );

    expect(unit.unitId).toBe("server-unit-1");
    expect(unit.unitType).toBe("sheet");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("uploads Office files to the Trunk office-import route and opens the created Resource", async () => {
    let calls = 0;
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        expect(path).toBe("/api/resources/office-import?spaceId=space-1&name=Report&unitType=doc");
        expect(init?.method).toBe("POST");
        expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("trunk-key-1");
        return Response.json(
          {
            operation: { id: "op-1", state: "completed" },
            node: {
              id: "node-9",
              resource: { id: "res-9", kind: "univer", unitType: "doc" },
            },
          },
          { status: 201 },
        );
      }
      expect(path).toBe("/api/resources/res-9/open");
      return Response.json({
        resource: {
          id: "res-9",
          kind: "univer",
          unitId: "unit-9",
          unitType: "doc",
          nodeId: "node-9",
          spaceId: "space-1",
          name: "Report",
          accessRole: "owner",
          editorMode: "edit",
        },
      });
    });

    const created = await importTrunkOfficeFile(
      { request },
      {
        spaceId: "space-1",
        parentNodeId: null,
        name: "Report",
        fileName: "report.docx",
        bytes: new Uint8Array([9, 8, 7]),
        idempotencyKey: "trunk-key-1",
      },
    );

    expect(created).toEqual({
      resourceId: "res-9",
      nodeId: "node-9",
      unitId: "unit-9",
      unitType: "doc",
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("downloads Worktree and Trunk exports from server export routes", async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      expect(init?.method).toBe("GET");
      if (path.startsWith("/api/worktrees/")) {
        expect(path).toBe("/api/worktrees/wt-1/units/u-1/export?format=xlsx&revision=4");
        return new Response(new Uint8Array([80, 75, 3, 4]), { status: 200 });
      }
      expect(path).toBe("/api/units/u-2/export?format=csv");
      return new Response(new TextEncoder().encode("a,b\n1,2\n"), { status: 200 });
    });

    const wt = await exportOfficeFile(
      { request },
      {
        worktreeId: "wt-1",
        unitId: "u-1",
        unitType: "sheet",
        outputPath: "out.xlsx",
        revision: 4,
      },
    );
    expect(wt.format).toBe("xlsx");
    expect(wt.bytes).toEqual(new Uint8Array([80, 75, 3, 4]));

    const trunk = await exportOfficeFile(
      { request },
      {
        unitId: "u-2",
        unitType: "sheet",
        outputPath: "out.csv",
      },
    );
    expect(trunk.format).toBe("csv");
    expect(new TextDecoder().decode(trunk.bytes)).toBe("a,b\n1,2\n");
  });
});
