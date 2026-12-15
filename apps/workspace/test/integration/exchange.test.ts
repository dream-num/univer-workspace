import { interactivePrincipal } from "../fixtures/principal.js";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { decode } from "@msgpack/msgpack";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { Readable } from "node:stream";
import { transformSnapshotToPdfData, transformSnapshotToSlideData, transformSnapshotToWorkbookData } from "@univerjs-pro/collaboration";
import { getSlidesEmptySnapshot, PageElementTypeEnum, type ISlideData } from "@univerjs-pro/slides";
import {
  getPdfsEmptySnapshot,
  PdfEditability,
  PdfObjectOrigin,
  PdfObjectType,
  ptToEmu,
  type IPdfTextObject,
  type IPdfUnitData,
} from "@univerjs-pro/pdfs";
import {
  ExchangeFormat,
  exportToBuffer,
  importBuffer,
} from "@univerjs-pro/exchange-node";
import { XMLParser } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate";
import {
  type IWorkbookData,
  ImageSourceType,
  UniverInstanceType,
} from "@univerjs/core";
import { ErrorCode, UniverType } from "@univerjs/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  createSqliteTestApplication,
  type SqliteTestApplication,
} from "../support/sqlite/test-application.js";
import { blankUnitData } from "../../server/src/integrations/univer/unit-store.js";

const applications: SqliteTestApplication[] = [];
const servers: Server[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeServer));
  await Promise.all(
    applications.splice(0).map((application) => application.close())
  );
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Universer Exchange protocol", () => {
  it("imports Office files directly into a Worktree with server-owned unitId, idempotency, and direct export (univer-cli#96)", async () => {
    const { application, origin } = await startApplication();
    const { userId, cookie } = await register(application, "direct-worktree-import-owner");
    const space = (await application.spaces.list(userId)).spaces.find(
      (candidate) => candidate.type === "personal"
    )!;
    const worktree = await application.worktrees.create(userId, randomUUID(), {
      kind: "user",
      name: "Import",
      summary: null,
    });
    const bytes = await readFile(new URL("../fixtures/office/charts.xlsx", import.meta.url));
    const key = "workspace-import-test-01";
    const postImport = (name: string) => {
      const form = new FormData();
      form.append("file", new File([bytes], "charts.xlsx"));
      const params = new URLSearchParams({ spaceId: space.id, name, unitType: "sheet" });
      return fetch(
        `${origin}/api/worktrees/${encodeURIComponent(worktree.body.id)}/office-import?${params}`,
        {
          method: "POST",
          headers: { cookie, "Idempotency-Key": key },
          body: form,
        }
      );
    };

    const first = await postImport("Charts");
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as {
      readonly unit: { readonly unitId: string; readonly unitType: string; readonly source: string };
    };
    const unitId = firstBody.unit.unitId;
    expect(firstBody.unit).toMatchObject({ unitId, unitType: "sheet", source: "worktree" });

    // Idempotent replay returns the exact same Unit without creating a duplicate.
    const replay = await postImport("Charts");
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { readonly unit: { readonly unitId: string } }).unit.unitId).toBe(
      unitId
    );

    // Reusing the Idempotency-Key with a different intent fails with 409.
    const conflict = await postImport("Different Name");
    expect(conflict.status).toBe(409);

    // Verify workbook id, drawing unitId, and chart references all match the server-assigned unitId.
    const comparison = await fetch(
      `${origin}/universer-api/worktrees/${worktree.body.id}/units/${unitId}/comparison`,
      { headers: { cookie } }
    );
    expect(comparison.status).toBe(200);
    const workbook: IWorkbookData = (await comparison.json()).right.unitData;
    expect(workbook.id).toBe(unitId);
    const drawings = JSON.parse(
      workbook.resources!.find((resource) => resource.name === "SHEET_DRAWING_PLUGIN")!.data
    );
    const charts = JSON.parse(
      workbook.resources!.find((resource) => resource.name === "SHEET_CHART_PLUGIN")!.data
    );
    const [dataSheet, chartSheet] = workbook.sheetOrder;
    for (const sheetId of [dataSheet!, chartSheet!]) {
      expect(drawings[sheetId].data[charts[sheetId][0].id]).toMatchObject({
        unitId,
        subUnitId: sheetId,
      });
      expect(charts[sheetId][0].rangeInfo).toMatchObject({
        rangeInfo: { unitId, subUnitId: dataSheet },
      });
    }

    // Export directly from the Worktree as XLSX and CSV, and verify revision mismatch returns 409.
    const xlsxExport = await fetch(
      `${origin}/api/worktrees/${worktree.body.id}/units/${unitId}/export?format=xlsx`,
      { headers: { cookie } }
    );
    expect(xlsxExport.status).toBe(200);
    expect(xlsxExport.headers.get("x-univer-unit-type")).toBe("sheet");
    const xlsxBytes = Buffer.from(await xlsxExport.arrayBuffer());
    expect(xlsxBytes.subarray(0, 2).toString()).toBe("PK");

    const csvExport = await fetch(
      `${origin}/api/worktrees/${worktree.body.id}/units/${unitId}/export?format=csv`,
      { headers: { cookie } }
    );
    expect(csvExport.status).toBe(200);
    expect(csvExport.headers.get("x-univer-unit-type")).toBe("sheet");
    expect((await csvExport.text()).length).toBeGreaterThan(0);

    const wrongRevision = await fetch(
      `${origin}/api/worktrees/${worktree.body.id}/units/${unitId}/export?format=xlsx&revision=999`,
      { headers: { cookie } }
    );
    expect(wrongRevision.status).toBe(409);
  }, 30_000);

  it("stores embedded Worktree Office import assets under Worktree scope and exports them back", async () => {
    const { application, origin } = await startApplication();
    const { userId, cookie } = await register(application, "worktree-asset-import-owner");
    const space = (await application.spaces.list(userId)).spaces.find(
      (candidate) => candidate.type === "personal"
    )!;
    const worktree = await application.worktrees.create(userId, randomUUID(), {
      kind: "user",
      name: "Deck Import",
      summary: null,
    });
    const form = new FormData();
    form.append("file", await oleFixture());
    const params = new URLSearchParams({ spaceId: space.id, name: "Deck With Assets" });
    const imported = await fetch(
      `${origin}/api/worktrees/${encodeURIComponent(worktree.body.id)}/office-import?${params}`,
      {
        method: "POST",
        headers: { cookie, "Idempotency-Key": randomUUID() },
        body: form,
      }
    );
    expect(imported.status).toBe(201);
    const { unit } = (await imported.json()) as {
      readonly unit: { readonly unitId: string; readonly unitType: string };
    };
    expect(unit.unitType).toBe("slide");

    const assets = listAssets(application);
    expect(assets.length).toBeGreaterThan(0);
    expect(
      assets.every((asset) => asset.unit_id === unit.unitId && asset.worktree_id === worktree.body.id)
    ).toBe(true);

    const exported = await fetch(
      `${origin}/api/worktrees/${encodeURIComponent(worktree.body.id)}/units/${encodeURIComponent(unit.unitId)}/export?format=pptx`,
      { headers: { cookie } }
    );
    expect(exported.status).toBe(200);
    expect(exported.headers.get("x-univer-unit-type")).toBe("slide");
    const bytes = Buffer.from(await exported.arrayBuffer());
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
  }, 60_000);

  it("imports Office files directly into a Fork and into Trunk with matching unitId", async () => {
    const { application, origin } = await startApplication();
    const { cookie } = await register(application, "direct-fork-trunk-owner");
    const teamResponse = await fetch(`${origin}/api/team-spaces`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Finance" }),
    });
    expect(teamResponse.status).toBe(201);
    const teamSpaceId = ((await teamResponse.json()) as { readonly id: string }).id;
    const forkResponse = await fetch(`${origin}/api/forks`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ upstreamSpaceId: teamSpaceId, name: "office-import-fork" }),
    });
    expect(forkResponse.status).toBe(201);
    const forkId = ((await forkResponse.json()) as { readonly id: string }).id;

    const bytes = await readFile(new URL("../fixtures/office/charts.xlsx", import.meta.url));
    const forkForm = new FormData();
    forkForm.append("file", new File([bytes], "charts.xlsx"));
    const forkParams = new URLSearchParams({ spaceId: teamSpaceId, name: "Fork Charts" });
    const forkImported = await fetch(
      `${origin}/api/forks/${encodeURIComponent(forkId)}/office-import?${forkParams}`,
      {
        method: "POST",
        headers: { cookie, "Idempotency-Key": randomUUID() },
        body: forkForm,
      }
    );
    expect(forkImported.status).toBe(201);
    const forkBody = (await forkImported.json()) as {
      readonly worktree: { readonly id: string };
      readonly unit: { readonly unitId: string; readonly unitType: string };
    };
    expect(forkBody.unit.unitType).toBe("sheet");
    const forkComparison = await fetch(
      `${origin}/universer-api/worktrees/${forkBody.worktree.id}/units/${forkBody.unit.unitId}/comparison`,
      { headers: { cookie } }
    );
    expect(forkComparison.status).toBe(200);
    const forkWorkbook: IWorkbookData = (await forkComparison.json()).right.unitData;
    expect(forkWorkbook.id).toBe(forkBody.unit.unitId);

    const trunkKey = randomUUID();
    const postTrunk = () => {
      const form = new FormData();
      form.append("file", new File([bytes], "charts.xlsx"));
      const params = new URLSearchParams({ spaceId: teamSpaceId, name: "Trunk Charts" });
      return fetch(`${origin}/api/resources/office-import?${params}`, {
        method: "POST",
        headers: { cookie, "Idempotency-Key": trunkKey },
        body: form,
      });
    };
    const trunkFirst = await postTrunk();
    expect(trunkFirst.status).toBe(201);
    const trunkBody = (await trunkFirst.json()) as {
      readonly node: { readonly resource: { readonly unitId: string; readonly unitType: string } };
    };
    const trunkUnitId = trunkBody.node.resource.unitId;
    expect(trunkBody.node.resource.unitType).toBe("sheet");

    const trunkReplay = await postTrunk();
    expect(trunkReplay.status).toBe(200);
    expect(
      (
        (await trunkReplay.json()) as {
          readonly node: { readonly resource: { readonly unitId: string } };
        }
      ).node.resource.unitId
    ).toBe(trunkUnitId);

    const trunkExport = await fetch(
      `${origin}/api/units/${encodeURIComponent(trunkUnitId)}/export?format=xlsx`,
      { headers: { cookie } }
    );
    expect(trunkExport.status).toBe(200);
    expect(trunkExport.headers.get("x-univer-unit-type")).toBe("sheet");
    expect(Buffer.from(await trunkExport.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
  }, 30_000);

  it.each(["/universer-api/exchange/import", `/universer-api/exchange/${UniverType.UNIVER_SHEET}/import`])(
    "keeps imported chart references on the reserved Unit through %s",
    async (path) => {
      const { application, origin } = await startApplication();
      const owner = await register(application, "chart-import-owner");
      const bytes = await readFile(new URL("../fixtures/office/charts.xlsx", import.meta.url));
      const uploaded = await uploadExchangeFile(origin, owner.cookie, new File([bytes], "charts.xlsx"));
      const imported = await waitForTask(origin, owner.cookie, await startTask(origin, owner.cookie, path, {
        fileID: uploaded.body.FileId, outputType: 1,
      }));
      expect(imported).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
      const unitId = imported.import!.unitID;
      const database = new DatabaseSync(join(directories.at(-1)!, "collaboration.sqlite"), { readOnly: true });
      try {
        const row = database.prepare("SELECT payload FROM collaboration_snapshots WHERE unit_id = ? ORDER BY revision DESC LIMIT 1")
          .get(unitId) as { readonly payload: Uint8Array };
        const blocks = database.prepare("SELECT payload FROM collaboration_sheet_blocks WHERE unit_id = ?")
          .all(unitId) as { readonly payload: Uint8Array }[];
        const workbook = await transformSnapshotToWorkbookData(decode(row.payload) as never, blocks.map(block => decode(block.payload)) as never);
        expect(workbook.id).toBe(unitId);
        const charts = JSON.parse(workbook.resources!.find(resource => resource.name === "SHEET_CHART_PLUGIN")!.data);
        const drawings = JSON.parse(workbook.resources!.find(resource => resource.name === "SHEET_DRAWING_PLUGIN")!.data);
        const [dataSheet, chartSheet] = workbook.sheetOrder;
        for (const sheetId of [dataSheet!, chartSheet!]) {
          expect(charts[sheetId]).toHaveLength(1);
          expect(charts[sheetId][0].rangeInfo).toMatchObject({
            rangeInfo: { unitId, subUnitId: dataSheet },
            header: { titles: { values: { "1": { type: "reference", source: { unitId, subUnitId: dataSheet } } } } },
          });
          expect(drawings[sheetId].data[charts[sheetId][0].id]).toMatchObject({ unitId, subUnitId: sheetId });
        }
      } finally {
        database.close();
      }
    },
    20_000,
  );

  it("exports authorized Workspace images in slides and refuses images the viewer cannot read", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "image-export-owner");
    const viewer = await register(application, "image-export-viewer");
    const space = (await application.spaces.list(owner.userId)).spaces.find(space => space.type === "personal")!;
    const carrier = await application.resources.create(owner.userId, randomUUID(), {
      name: "Image source", spaceId: space.id, parentNodeId: null, kind: "univer", unitType: "slide",
    });
    const resource = carrier.body.node.resource!;
    if (resource.kind !== "univer") throw new Error("Expected Univer Resource");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
    const asset = await application.univerAssets.upload(owner.userId, { kind: "trunk" }, {
      size: png.length, source: 3, assign: resource.unitId, filename: "image.png",
      declaredMediaType: "image/png", body: Readable.from(png),
    });
    const data = getSlidesEmptySnapshot("deck", undefined, "Deck with image");
    const slide = data.slides[data.slideOrder[0]!]!;
    slide.elements.image = { id: "image", type: PageElementTypeEnum.Image, imageSourceType: ImageSourceType.UUID, source: asset.FileId,
      transform: { left: 20, top: 20, width: 100, height: 100, rotation: 0 } };
    slide.elementOrder.push("image");
    const master = data.masterPages![data.masterPageOrder![0]!]!;
    master.elements["master-image"] = { ...slide.elements.image, id: "master-image" };
    master.elementOrder.push("master-image");
    const deck = await application.resources.create(owner.userId, randomUUID(), {
      name: "Deck with image", spaceId: space.id, parentNodeId: null, kind: "univer", unitType: "slide",
      initialData: { ...data },
    });
    const deckResource = deck.body.node.resource!;
    if (deckResource.kind !== "univer") throw new Error("Expected Univer Resource");
    await application.permissions.upsertNodeGrant(interactivePrincipal(owner.userId), deck.body.node.id, viewer.userId, { role: "viewer" });
    const start = () => startTask(origin, viewer.cookie, `/universer-api/exchange/${UniverType.UNIVER_SLIDE}/export`, {
      unitID: deckResource.unitId, type: UniverInstanceType.UNIVER_SLIDE, format: ExchangeFormat.PPTX,
    });
    expect(await waitForTask(origin, viewer.cookie, await start())).toMatchObject({ status: "failed" });
    await application.permissions.upsertNodeGrant(interactivePrincipal(owner.userId), carrier.body.node.id, viewer.userId, { role: "viewer" });
    const result = await waitForTask(origin, viewer.cookie, await start());
    expect(result, JSON.stringify(result)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const file = await downloadArtifact(origin, viewer.cookie, result.export!.fileID);
    const imported = await importBuffer(file, { type: UniverInstanceType.UNIVER_SLIDE, fileName: "images.pptx" });
    expect(JSON.stringify(imported)).toContain(png.toString("base64"));
    expect(slide.elements.image.source).toBe(asset.FileId);
    expect(count(application, "univer_assets")).toBe(1);
  }, 20_000);

  it("imports an Office file as a product Resource and exports it for viewers", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "exchange-owner");
    const viewer = await register(application, "exchange-viewer");
    const outsider = await register(application, "exchange-outsider");
    const personalSpace = (await application.spaces.list(owner.userId))
      .spaces.find((space) => space.type === "personal");
    expect(personalSpace).toBeDefined();
    const imports = await application.nodes.create(owner.userId, {
      spaceId: personalSpace!.id,
      parentNodeId: null,
      name: "Imports",
    });
    const source = await workbookFile("Revenue", "quarterly-plan");
    const upload = await uploadExchangeFile(origin, owner.cookie, source);

    expect(upload.response.status).toBe(201);
    expect(upload.body.FileId).toEqual(expect.any(String));
    expect(count(application, "univer_assets")).toBe(0);

    const importedTask = await startTask(
      origin,
      owner.cookie,
      "/universer-api/exchange/import",
      {
        fileID: upload.body.FileId,
        outputType: 1,
        spaceId: personalSpace!.id,
        parentNodeId: imports.id,
      }
    );
    const imported = await waitForTask(origin, owner.cookie, importedTask);
    expect(imported.error.code).toBe(ErrorCode.OK);
    expect(imported.status).toBe("done");
    expect(imported.import?.unitID).toEqual(expect.any(String));

    const access = await application.access.resolveUnit(
      owner.userId,
      imported.import!.unitID
    );
    expect(access).toMatchObject({
      kind: "univer",
      unitType: "sheet",
      node: {
        name: "quarterly-plan",
        parentNodeId: imports.id,
        spaceType: "personal",
      },
    });
    expect(count(application, "nodes")).toBe(2);
    expect(count(application, "resources")).toBe(1);
    expect(count(application, "univer_resources")).toBe(1);

    await expectTaskStart(
      origin,
      outsider.cookie,
      `/universer-api/exchange/${UniverType.UNIVER_SHEET}/export`,
      {
        unitID: imported.import!.unitID,
        type: UniverInstanceType.UNIVER_SHEET,
        format: ExchangeFormat.XLSX,
      },
      404
    );

    await application.permissions.upsertNodeGrant(
      interactivePrincipal(owner.userId),
      access!.node.id,
      viewer.userId,
      { role: "viewer" }
    );
    const exportedTask = await startTask(
      origin,
      viewer.cookie,
      `/universer-api/exchange/${UniverType.UNIVER_SHEET}/export`,
      {
        unitID: imported.import!.unitID,
        type: UniverInstanceType.UNIVER_SHEET,
        format: ExchangeFormat.XLSX,
      }
    );
    const exported = await waitForTask(origin, viewer.cookie, exportedTask);
    expect(exported).toMatchObject({
      error: { code: ErrorCode.OK },
      status: "done",
      export: { fileID: expect.any(String) },
    });

    const hiddenTask = await fetch(
      `${origin}/universer-api/exchange/task/${exportedTask}`,
      { headers: { cookie: outsider.cookie } }
    );
    expect(hiddenTask.status).toBe(200);
    await expect(hiddenTask.json()).resolves.toMatchObject({
      error: { code: ErrorCode.NOT_FOUND },
      status: "failed",
    });
    expect(
      (
        await fetch(
          `${origin}/universer-api/file/${exported.export!.fileID}/sign-url`,
          { headers: { cookie: outsider.cookie } }
        )
      ).status
    ).toBe(404);

    const downloaded = await downloadArtifact(
      origin,
      viewer.cookie,
      exported.export!.fileID
    );
    const workbook = await importBuffer(downloaded, {
      type: UniverInstanceType.UNIVER_SHEET,
      fileName: "exported.xlsx",
    });
    const worksheet = workbook.sheets[workbook.sheetOrder[0]!];
    expect(worksheet?.cellData?.[0]?.[0]?.v).toBe("Revenue");
  }, 20_000);

  it("recalculates Sheet formulas and dynamic array spills on task and direct exports", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "array-export-owner");
    const personalSpace = (await application.spaces.list(owner.userId)).spaces.find(
      (space) => space.type === "personal"
    );
    expect(personalSpace).toBeDefined();
    const created = await application.resources.create(owner.userId, randomUUID(), {
      kind: "univer",
      spaceId: personalSpace!.id,
      parentNodeId: null,
      name: "Array Export",
      unitType: "sheet",
    });
    if (created.status === 202) throw new Error("Sheet Unit creation is pending.");
    const unitId = created.body.node.resource!.unitId;
    const resourceId = created.body.node.resource!.id;
    const worktree = (
      await application.worktrees.create(owner.userId, randomUUID(), {
        kind: "user",
        name: "Formula Export",
        summary: null,
      })
    ).body;
    await application.worktrees.addUnit(owner.userId, worktree.id, randomUUID(), {
      source: "trunk",
      resourceId,
    });
    const comparison = await fetch(
      `${origin}/universer-api/worktrees/${encodeURIComponent(worktree.id)}/units/${encodeURIComponent(unitId)}/comparison`,
      { headers: { cookie: owner.cookie } }
    );
    expect(comparison.status).toBe(200);
    const workbook: IWorkbookData = (await comparison.json()).right.unitData;
    const sheetId = workbook.sheetOrder[0]!;
    const draftUnit = (await application.worktrees.get(owner.userId, worktree.id)).worktree.units.find(
      (candidate) => candidate.unitId === unitId
    )!;
    const submitted = await application.worktrees.submitChangeset(owner.userId, worktree.id, unitId, {
      changeset: {
        unitID: unitId,
        type: UniverType.UNIVER_SHEET,
        baseRev: draftUnit.draftHeadRevision,
        revision: draftUnit.draftHeadRevision + 1,
        sid: randomUUID(),
        reqId: 1,
        userID: "",
        memberID: "",
        createTime: 1,
        mutations: [
          {
            id: "sheet.mutation.set-range-values",
            data: JSON.stringify({
              unitId,
              subUnitId: sheetId,
              cellValue: {
                0: {
                  0: { f: "=1+1", v: 99 },
                  1: { v: 3 },
                  2: { f: "=SEQUENCE(B1)" },
                },
              },
            }),
          },
        ],
      },
    });
    expect(submitted.status).toBe("committed");

    const ooxmlArrayTags = new Set(["row", "c", "metadataType", "bk", "rc"]);
    const ooxmlParser = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      removeNSPrefix: true,
      alwaysCreateTextNode: true,
      isArray: (name) => ooxmlArrayTags.has(name),
    });
    interface SheetCellXml {
      "@_r": string;
      "@_cm"?: string;
      f?: { "@_t"?: string; "@_ref"?: string; "#text"?: string };
      v?: { "#text"?: string };
    }
    const assertXlsxExport = (bytes: Buffer) => {
      const entries = unzipSync(bytes);
      const sheetBytes = entries["xl/worksheets/sheet1.xml"];
      expect(sheetBytes).toBeDefined();
      const sheet = ooxmlParser.parse(strFromU8(sheetBytes!)) as {
        worksheet?: { sheetData?: { row?: Array<{ c?: SheetCellXml[] }> } };
      };
      const cells = new Map(
        (sheet.worksheet?.sheetData?.row ?? [])
          .flatMap((row) => row.c ?? [])
          .map((cell) => [cell["@_r"], cell])
      );
      expect(cells.get("A1")?.f?.["#text"]).toBe("1+1");
      expect(Number(cells.get("A1")?.v?.["#text"])).toBe(2);
      expect(Number(cells.get("B1")?.v?.["#text"])).toBe(3);
      expect(cells.get("C1")).toMatchObject({
        "@_r": "C1",
        f: {
          "@_t": "array",
          "@_ref": "C1:C3",
          "#text": expect.stringContaining("SEQUENCE(B1)"),
        },
      });
      expect(Number(cells.get("C1")?.v?.["#text"])).toBe(1);
      expect(Number(cells.get("C2")?.v?.["#text"])).toBe(2);
      expect(Number(cells.get("C3")?.v?.["#text"])).toBe(3);

      const cmIndex = Number(cells.get("C1")?.["@_cm"]);
      expect(cmIndex).toBeGreaterThan(0);
      const metadataBytes = entries["xl/metadata.xml"];
      expect(metadataBytes).toBeDefined();
      const metadata = (
        ooxmlParser.parse(strFromU8(metadataBytes!)) as {
          metadata?: {
            metadataTypes?: { metadataType?: Array<{ "@_name"?: string }> };
            cellMetadata?: { bk?: Array<{ rc?: Array<{ "@_t"?: string }> }> };
          };
        }
      ).metadata;
      const typeIndex = Number(metadata?.cellMetadata?.bk?.[cmIndex - 1]?.rc?.[0]?.["@_t"]);
      expect(metadata?.metadataTypes?.metadataType?.[typeIndex - 1]?.["@_name"]).toBe("XLDAPR");
    };

    const worktreeDirectXlsx = await fetch(
      `${origin}/api/worktrees/${encodeURIComponent(worktree.id)}/units/${encodeURIComponent(unitId)}/export?format=xlsx`,
      { headers: { cookie: owner.cookie } }
    );
    expect(worktreeDirectXlsx.status).toBe(200);
    assertXlsxExport(Buffer.from(await worktreeDirectXlsx.arrayBuffer()));

    await application.worktrees.markReady(owner.userId, worktree.id);
    const merged = await application.worktrees.merge(owner.userId, worktree.id, randomUUID());
    expect(merged.worktree.state).toBe("merged");

    const taskId = await startTask(
      origin,
      owner.cookie,
      `/universer-api/exchange/${UniverType.UNIVER_SHEET}/export`,
      { unitID: unitId, type: UniverInstanceType.UNIVER_SHEET, format: ExchangeFormat.XLSX }
    );
    const task = await waitForTask(origin, owner.cookie, taskId);
    expect(task).toMatchObject({ error: { code: ErrorCode.OK }, status: "done" });
    assertXlsxExport(await downloadArtifact(origin, owner.cookie, task.export!.fileID));

    const directXlsx = await fetch(
      `${origin}/api/units/${encodeURIComponent(unitId)}/export?format=xlsx`,
      { headers: { cookie: owner.cookie } }
    );
    expect(directXlsx.status).toBe(200);
    assertXlsxExport(Buffer.from(await directXlsx.arrayBuffer()));

    const directCsv = await fetch(
      `${origin}/api/units/${encodeURIComponent(unitId)}/export?format=csv`,
      { headers: { cookie: owner.cookie } }
    );
    expect(directCsv.status).toBe(200);
    const csvRows = (await directCsv.text())
      .trim()
      .split(/\r?\n/u)
      .map((line) => line.split(",").map((cell) => (cell === "" ? "" : Number(cell))))
      .filter((row) => row.some((cell) => cell !== ""));
    expect(csvRows).toEqual([
      [2, 3, 1],
      ["", "", 2],
      ["", "", 3],
    ]);
  }, 30_000);

  it("exports a PDF Unit as a PDF file and imports a PDF file as a PDF Unit", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "pdf-owner");
    const personalSpace = (await application.spaces.list(owner.userId))
      .spaces.find((space) => space.type === "personal");
    expect(personalSpace).toBeDefined();
    const created = await application.resources.create(
      owner.userId,
      randomUUID(),
      {
        kind: "univer",
        spaceId: personalSpace!.id,
        parentNodeId: null,
        name: "Brochure",
        unitType: "pdf",
      }
    );
    if (created.status === 202) throw new Error("PDF Unit creation is pending.");
    const unitId = created.body.node.resource?.unitId;
    expect(unitId).toEqual(expect.any(String));

    const exportedTask = await startTask(
      origin,
      owner.cookie,
      "/universer-api/exchange/7/export",
      { unitID: unitId, format: "pdf" }
    );
    const exported = await waitForTask(origin, owner.cookie, exportedTask);
    expect(exported.error.code).toBe(ErrorCode.OK);
    expect(exported.status).toBe("done");
    const pdf = await downloadArtifact(origin, owner.cookie, exported.export!.fileID);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const upload = await uploadExchangeFile(
      origin,
      owner.cookie,
      new File([pdf], "brochure.pdf", { type: "application/pdf" })
    );
    expect(upload.response.status).toBe(201);
    const importedTask = await startTask(
      origin,
      owner.cookie,
      "/universer-api/exchange/import",
      { fileID: upload.body.FileId, outputType: 1 }
    );
    const imported = await waitForTask(origin, owner.cookie, importedTask);
    expect(imported.error.code).toBe(ErrorCode.OK);
    expect(imported.status).toBe("done");
    expect(imported.import?.unitID).toEqual(expect.any(String));
    expect(imported.import?.unitID).not.toBe(unitId);
    expect(
      await application.access.resolveUnit(owner.userId, imported.import!.unitID)
    ).toMatchObject({
      kind: "univer",
      unitType: "pdf",
      node: { name: "brochure" },
    });

    await expectTaskStart(
      origin,
      owner.cookie,
      "/universer-api/exchange/7/export",
      { unitID: unitId, format: "docx" },
      400
    );
  });

  // SDK 1.4.0 (unchanged since 1.3.1): the PDF editor reducer (`updateObjectPatch`) mirrors
  // every overlay-object edit into `editState.objectPatches` and keeps entries of removed
  // objects; the native exporter reads that map as patches to imported source objects and
  // fails a Unit without a source PDF with "source-less PDF cannot apply imported semantic
  // patches". Workspace keeps the SDK behavior; enable this case with the SDK release that
  // fixes it.
  it.skip("exports a blank PDF Unit after editor edits", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "pdf-editor-owner");
    const unitId = randomUUID();
    const unit = getPdfsEmptySnapshot(unitId, "Notes");
    const page = unit.document.pages[0]!;
    const object: IPdfTextObject = {
      id: `${unitId}:object:text`,
      type: PdfObjectType.TEXT_BOX,
      origin: PdfObjectOrigin.USER_CREATED,
      editability: PdfEditability.SEMANTIC,
      bbox: [ptToEmu(48), ptToEmu(48), ptToEmu(300), ptToEmu(72)],
      runs: [{ text: "Edited note", fontFamily: "Arial", fontSize: 12 }],
    };
    unit.editState.overlayObjects[object.id] = { object, pageId: page.id, zIndex: 0 };
    unit.editState.objectPatches[object.id] = {
      objectId: object.id,
      pageId: page.id,
      bbox: object.bbox,
      text: { range: { start: 0, end: 0 }, text: "Edited note", runs: object.runs },
    };
    unit.editState.objectPatches[`${unitId}:object:removed`] = {
      objectId: `${unitId}:object:removed`,
      pageId: page.id,
      bbox: [0, 0, ptToEmu(10), ptToEmu(10)],
    };
    const snapshotJson = JSON.stringify({
      snapshot: {
        unitID: unitId,
        rev: 1,
        type: UniverType.UNIVER_PDF,
        pdf: {
          unitID: unitId,
          rev: 1,
          creator: "",
          name: "Notes",
          pdfModelSchema: "univer-pdf-unit",
          pdfModelSchemaVersion: 1,
          originalMeta: Buffer.from(JSON.stringify(unit)).toString("base64"),
        },
      },
      sheetBlocks: {},
    });
    const upload = await uploadExchangeFile(
      origin,
      owner.cookie,
      new File([snapshotJson], "notes.json", { type: "application/json" })
    );
    expect(upload.response.status).toBe(201);

    const exportedTask = await startTask(
      origin,
      owner.cookie,
      "/universer-api/exchange/7/export",
      { jsonID: upload.body.FileId, format: "pdf" }
    );
    const exported = await waitForTask(origin, owner.cookie, exportedTask);
    expect(exported.error.code).toBe(ErrorCode.OK);
    expect(exported.status).toBe("done");
    const pdf = await downloadArtifact(origin, owner.cookie, exported.export!.fileID);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const reimported = (await importBuffer(pdf, {
      type: UniverInstanceType.UNIVER_PDF,
      format: ExchangeFormat.PDF,
      fileName: "notes.pdf",
    } as never)) as unknown as IPdfUnitData;
    expect(JSON.stringify(reimported.document)).toContain("Edited note");
  }, 20_000);

  it("round-trips the client JSON snapshot flow", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "exchange-json-owner");
    const source = await workbookFile("JSON round trip", "snapshot-source");
    const uploaded = await uploadExchangeFile(origin, owner.cookie, source);
    const importedTask = await startTask(
      origin,
      owner.cookie,
      `/universer-api/exchange/${UniverType.UNIVER_SHEET}/import`,
      { fileID: uploaded.body.FileId, outputType: 2 }
    );
    const imported = await waitForTask(origin, owner.cookie, importedTask);
    expect(imported).toMatchObject({
      error: { code: ErrorCode.OK },
      status: "done",
      import: { outputType: 2, jsonID: expect.any(String) },
    });
    expect(count(application, "resources")).toBe(0);

    const snapshotBuffer = await downloadArtifact(
      origin,
      owner.cookie,
      imported.import!.jsonID
    );
    const snapshotJson = JSON.parse(snapshotBuffer.toString("utf8")) as {
      readonly snapshot: { readonly workbook?: { readonly originalMeta?: unknown } };
      readonly sheetBlocks: Readonly<Record<string, { readonly data?: unknown }>>;
    };
    expect(snapshotJson.snapshot.workbook?.originalMeta).toEqual(
      expect.any(String)
    );
    expect(Object.values(snapshotJson.sheetBlocks)[0]?.data).toEqual(
      expect.any(String)
    );

    const compressed = deflateRawSync(snapshotBuffer);
    const compressedUpload = await uploadExchangeFile(
      origin,
      owner.cookie,
      new File([compressed], "snapshot.json", {
        type: "application/json",
      }),
      { declaredSize: snapshotBuffer.byteLength, flate: true }
    );
    expect(compressedUpload.response.status).toBe(201);

    const exportedTask = await startTask(
      origin,
      owner.cookie,
      `/universer-api/exchange/${UniverType.UNIVER_SHEET}/export`,
      {
        jsonID: compressedUpload.body.FileId,
        type: UniverInstanceType.UNIVER_SHEET,
        format: ExchangeFormat.XLSX,
      }
    );
    const exported = await waitForTask(origin, owner.cookie, exportedTask);
    const workbook = await importBuffer(
      await downloadArtifact(
        origin,
        owner.cookie,
        exported.export!.fileID
      ),
      {
        type: UniverInstanceType.UNIVER_SHEET,
        fileName: "round-trip.xlsx",
      }
    );
    const worksheet = workbook.sheets[workbook.sheetOrder[0]!];
    expect(worksheet?.cellData?.[0]?.[0]?.v).toBe("JSON round trip");
  }, 20_000);

  it.each([
    {
      unitType: "doc" as const,
      protocolType: UniverType.UNIVER_DOC,
      instanceType: UniverInstanceType.UNIVER_DOC,
      format: ExchangeFormat.DOCX,
    },
    {
      unitType: "slide" as const,
      protocolType: UniverType.UNIVER_SLIDE,
      instanceType: UniverInstanceType.UNIVER_SLIDE,
      format: ExchangeFormat.PPTX,
    },
    {
      unitType: "base" as const,
      protocolType: UniverType.UNIVER_BASE,
      instanceType: UniverInstanceType.UNIVER_BASE,
      format: ExchangeFormat.XLSX,
    },
  ])("imports and exports $unitType Office content", async (fixture) => {
    const { application, origin } = await startApplication();
    const owner = await register(
      application,
      `exchange-${fixture.unitType}-owner`
    );
    const source = await officeFile(fixture);
    const uploaded = await uploadExchangeFile(origin, owner.cookie, source);
    const taskId = await startTask(
      origin,
      owner.cookie,
      `/universer-api/exchange/${fixture.protocolType}/import`,
      { fileID: uploaded.body.FileId, outputType: 1 }
    );
    const imported = await waitForTask(origin, owner.cookie, taskId);
    expect(imported).toMatchObject({
      error: { code: ErrorCode.OK },
      status: "done",
      import: { unitID: expect.any(String) },
    });
    expect(
      await application.access.resolveUnit(owner.userId, imported.import!.unitID)
    ).toMatchObject({
      kind: "univer",
      unitType: fixture.unitType,
    });
    const exportTask = await startTask(
      origin, owner.cookie, `/universer-api/exchange/${fixture.protocolType}/export`,
      { unitID: imported.import!.unitID, type: fixture.instanceType, format: fixture.format }
    );
    const exported = await waitForTask(origin, owner.cookie, exportTask);
    expect(exported, JSON.stringify(exported)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const bytes = await downloadArtifact(origin, owner.cookie, exported.export!.fileID);
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
  });

  it("stores imported images and attachments as Trunk Assets of the new Unit", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "ole-import-owner");
    const uploaded = await uploadExchangeFile(origin, owner.cookie, await oleFixture());
    const imported = await waitForTask(
      origin,
      owner.cookie,
      await startTask(origin, owner.cookie, `/universer-api/exchange/${UniverType.UNIVER_SLIDE}/import`, {
        fileID: uploaded.body.FileId,
        outputType: 1,
      })
    );
    expect(imported, JSON.stringify(imported)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const unitId = imported.import!.unitID;

    const assets = listAssets(application);
    expect(assets.length).toBeGreaterThan(0);
    expect(assets.every((asset) => asset.unit_id === unitId && asset.worktree_id === null)).toBe(true);
    expect(assets.some((asset) => asset.original_filename.endsWith(".docx"))).toBe(true);
    expect(count(application, "univer_asset_uploads")).toBe(0);
    // The stored snapshot keeps Asset IDs, never the bytes.
    const serialized = JSON.stringify(storedSlideData(unitId));
    for (const asset of assets) expect(serialized).toContain(asset.id);
    expect(Buffer.byteLength(serialized)).toBeLessThan(200_000);

    // Exporting loads the stored files back through exchange-node.
    const exported = await waitForTask(
      origin,
      owner.cookie,
      await startTask(origin, owner.cookie, `/universer-api/exchange/${UniverType.UNIVER_SLIDE}/export`, {
        unitID: unitId, type: UniverInstanceType.UNIVER_SLIDE, format: ExchangeFormat.PPTX,
      })
    );
    expect(exported, JSON.stringify(exported)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const bytes = await downloadArtifact(origin, owner.cookie, exported.export!.fileID);
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
  }, 60_000);

  it("stores a PDF import's images as Trunk Assets the PDF Unit binds to", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "pdf-image-owner");
    const uploaded = await uploadExchangeFile(
      origin,
      owner.cookie,
      new File([pdfWithImage()], "picture.pdf", { type: "application/pdf" })
    );
    const imported = await waitForTask(
      origin,
      owner.cookie,
      await startTask(origin, owner.cookie, "/universer-api/exchange/import", {
        fileID: uploaded.body.FileId,
        outputType: 1,
      })
    );
    expect(imported, JSON.stringify(imported)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const unitId = imported.import!.unitID;

    const assets = listAssets(application);
    expect(assets.every((asset) => asset.unit_id === unitId && asset.worktree_id === null)).toBe(true);
    const assetIds = new Set(assets.map((asset) => asset.id));
    // The PDF editor draws an image only through its resource binding.
    const unit = storedPdfData(unitId);
    const images = Object.values(unit.document.assets.images);
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      const binding = unit.resourceBindings?.[image.decodedAssetId ?? image.id] ?? unit.resourceBindings?.[image.id];
      expect(binding, image.id).toMatchObject({ kind: "universer-resource", imageSourceType: ImageSourceType.UUID });
      expect(assetIds.has((binding as { source: string }).source)).toBe(true);
    }
    expect(count(application, "univer_asset_uploads")).toBe(0);

    // Exporting loads the stored files back through exchange-node.
    const exported = await waitForTask(
      origin,
      owner.cookie,
      await startTask(origin, owner.cookie, "/universer-api/exchange/7/export", { unitID: unitId, format: "pdf" })
    );
    expect(exported, JSON.stringify(exported)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const bytes = await downloadArtifact(origin, owner.cookie, exported.export!.fileID);
    expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  }, 60_000);

  it("converts a stored attachment into an online document next to its host and embeds it on export", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "ole-convert-owner");
    const viewer = await register(application, "ole-convert-viewer");
    const outsider = await register(application, "ole-convert-outsider");
    const personalSpace = (await application.spaces.list(owner.userId)).spaces.find((space) => space.type === "personal")!;
    const folder = await application.nodes.create(owner.userId, { spaceId: personalSpace.id, parentNodeId: null, name: "Decks" });
    const uploaded = await uploadExchangeFile(origin, owner.cookie, await oleFixture());
    const imported = await waitForTask(
      origin,
      owner.cookie,
      await startTask(origin, owner.cookie, `/universer-api/exchange/${UniverType.UNIVER_SLIDE}/import`, {
        fileID: uploaded.body.FileId, outputType: 1, spaceId: personalSpace.id, parentNodeId: folder.id,
      })
    );
    expect(imported).toMatchObject({ status: "done" });
    const hostUnitId = imported.import!.unitID;
    const hostNode = (await application.access.resolveUnit(owner.userId, hostUnitId))!.node;
    const attachment = listAssets(application).find((asset) => asset.original_filename.endsWith(".docx"))!;
    expect(attachment).toBeDefined();
    const convertPath = `/universer-api/exchange/${UniverType.UNIVER_DOC}/import`;
    const convertBody = { fileID: attachment.id, outputType: 1, sourceUnitID: hostUnitId };

    // Only a caller who can open the host may convert, and only the host's own attachments.
    await expectTaskStart(origin, outsider.cookie, convertPath, convertBody, 404);
    await expectTaskStart(origin, owner.cookie, convertPath, { ...convertBody, sourceUnitID: randomUUID() }, 404);
    await expectTaskStart(origin, owner.cookie, convertPath, { ...convertBody, outputType: 2 }, 400);

    const converted = await waitForTask(origin, owner.cookie, await startTask(origin, owner.cookie, convertPath, convertBody));
    expect(converted, JSON.stringify(converted)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const childUnitId = converted.import!.unitID;
    const child = (await application.access.resolveUnit(owner.userId, childUnitId))!;
    expect(child).toMatchObject({ kind: "univer", unitType: "doc" });
    // The online document lands in the host's folder; the attachment stays with the host.
    expect(child.node.parentNodeId).toBe(hostNode.parentNodeId);
    expect(child.node.spaceId).toBe(hostNode.spaceId);
    await expect(application.univerAssets.openContent(owner.userId, { kind: "trunk" }, attachment.id, undefined))
      .resolves.toMatchObject({ asset: { unit_id: hostUnitId } });

    // The client records the conversion on the host drawing as `oleOnlineUnit`; this host deck
    // carries that link so the online export has a child document to embed.
    const hostSlide = storedSlideData(hostUnitId);
    const oleElements = Object.values(hostSlide.slides)
      .flatMap((page) => Object.values(page.elements))
      .filter((element) => element.type === PageElementTypeEnum.Ole);
    expect(oleElements).toHaveLength(1);
    Object.assign(oleElements[0]!, { oleOnlineUnit: { unitId: childUnitId, type: UniverInstanceType.UNIVER_DOC } });
    const linkedDeck = await application.resources.create(owner.userId, randomUUID(), {
      name: "Linked deck", spaceId: personalSpace.id, parentNodeId: folder.id, kind: "univer", unitType: "slide",
      initialData: { ...hostSlide },
    });
    const linkedUnitId = (linkedDeck.body.node.resource as { readonly unitId: string }).unitId;

    // Exports that take files embed the online version by default; the others cannot ask for it.
    await application.permissions.upsertNodeGrant(interactivePrincipal(owner.userId), hostNode.id, viewer.userId, { role: "viewer" });
    await application.permissions.upsertNodeGrant(interactivePrincipal(owner.userId), linkedDeck.body.node.id, viewer.userId, { role: "viewer" });
    const exportPath = `/universer-api/exchange/${UniverType.UNIVER_SLIDE}/export`;
    const byDefault = { unitID: linkedUnitId, type: UniverInstanceType.UNIVER_SLIDE, format: ExchangeFormat.PPTX };
    await expectTaskStart(origin, owner.cookie, `/universer-api/exchange/${UniverType.UNIVER_SHEET}/export`, {
      unitID: linkedUnitId, type: UniverInstanceType.UNIVER_SHEET, format: ExchangeFormat.CSV, options: { oleAttachmentSource: "online", sheet: { csv: { sheetId: "x" } } },
    }, 400);
    await expectTaskStart(origin, owner.cookie, exportPath, { ...byDefault, options: { oleAttachmentSource: "latest" } }, 400);

    // A reader of the host who cannot open the converted document cannot export the host either,
    // unless the request asks for the original attachment files.
    const viewerDefault = await waitForTask(origin, viewer.cookie, await startTask(origin, viewer.cookie, exportPath, byDefault));
    expect(viewerDefault).toMatchObject({ status: "failed" });
    const viewerOriginal = await waitForTask(origin, viewer.cookie, await startTask(origin, viewer.cookie, exportPath, { ...byDefault, options: { oleAttachmentSource: "original" } }));
    expect(viewerOriginal, JSON.stringify(viewerOriginal)).toMatchObject({ status: "done" });

    const ownerDefault = await waitForTask(origin, owner.cookie, await startTask(origin, owner.cookie, exportPath, byDefault));
    expect(ownerDefault, JSON.stringify(ownerDefault)).toMatchObject({ status: "done", error: { code: ErrorCode.OK } });
    const bytes = await downloadArtifact(origin, owner.cookie, ownerDefault.export!.fileID);
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
  }, 90_000);

  it("preserves a UTF-8 filename when importing Office content", async () => {
    const { application, origin } = await startApplication();
    const owner = await register(application, "exchange-utf8-filename-owner");
    const generated = await officeFile({
      unitType: "slide",
      instanceType: UniverInstanceType.UNIVER_SLIDE,
      format: ExchangeFormat.PPTX,
    });
    const source = new File([await generated.arrayBuffer()], "AI转型.pptx", {
      type: generated.type,
    });
    const uploaded = await uploadExchangeFile(origin, owner.cookie, source);
    const taskId = await startTask(
      origin,
      owner.cookie,
      "/universer-api/exchange/import",
      { fileID: uploaded.body.FileId, outputType: 1 }
    );
    const imported = await waitForTask(origin, owner.cookie, taskId);

    expect(imported).toMatchObject({
      error: { code: ErrorCode.OK },
      status: "done",
      import: { unitID: expect.any(String) },
    });
    expect(
      await application.access.resolveUnit(owner.userId, imported.import!.unitID)
    ).toMatchObject({
      kind: "univer",
      unitType: "slide",
      node: { name: "AI转型" },
    });
  }, 20_000);
});

async function startApplication(): Promise<{
  readonly application: SqliteTestApplication;
  readonly origin: string;
}> {
  const directory = mkdtempSync(join(tmpdir(), "workspace-exchange-"));
  directories.push(directory);
  const application = await createSqliteTestApplication({
    host: "127.0.0.1",
    port: 0,
    database: { provider: "sqlite", filename: join(directory, "product.sqlite"), collaborationFilename: join(directory, "collaboration.sqlite") },
    blobDirectory: join(directory, "objects"),
    secureCookies: false,
    sessionTtlMs: 60_000,
  });
  applications.push(application);
  const server = createServer(application.app);
  servers.push(server);
  await listen(server);
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Server address is missing.");
  }
  return {
    application,
    origin: `http://127.0.0.1:${address.port}`,
  };
}

async function register(
  application: SqliteTestApplication,
  username: string
): Promise<{ readonly userId: string; readonly cookie: string }> {
  const issued = await application.identity.registerWithPassword({
    username,
    displayName: username,
    password: "correct horse battery staple",
  });
  return {
    userId: issued.view.user.id,
    cookie: `${application.identity.cookieName}=${issued.cookieValue}`,
  };
}

async function workbookFile(value: string, name: string): Promise<File> {
  const created = blankUnitData({
    unitId: randomUUID(),
    unitType: "sheet",
    name,
  });
  const workbook = created.data as IWorkbookData;
  const worksheet = workbook.sheets[workbook.sheetOrder[0]!];
  if (!worksheet) throw new Error("Fixture worksheet is missing.");
  worksheet.cellData = { 0: { 0: { v: value } } };
  const output = await exportToBuffer(workbook, {
    type: UniverInstanceType.UNIVER_SHEET,
    format: ExchangeFormat.XLSX,
  });
  return new File([output], `${name}.xlsx`, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

async function officeFile(fixture: {
  readonly unitType: "doc" | "slide" | "base";
  readonly instanceType: UniverInstanceType;
  readonly format: ExchangeFormat;
}): Promise<File> {
  const created = blankUnitData({
    unitId: randomUUID(),
    unitType: fixture.unitType,
    name: `Imported ${fixture.unitType}`,
  });
  const convert = exportToBuffer as unknown as (
    data: unknown,
    options: {
      readonly type: UniverInstanceType;
      readonly format: ExchangeFormat;
    }
  ) => Promise<Buffer>;
  const output = await convert(created.data, {
    type: fixture.instanceType,
    format: fixture.format,
  });
  return new File([output], `import.${fixture.format}`);
}

async function oleFixture(): Promise<File> {
  // A Slide with an embedded Office attachment and pictures; see test/fixtures/office/README.md.
  const bytes = await readFile(new URL("../fixtures/office/nested-ole.pptx", import.meta.url));
  return new File([bytes], "nested-ole.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

/** The PDF Unit data of the Unit's stored snapshot (Core v3 MessagePack in the collaboration database). */
function storedPdfData(unitId: string): IPdfUnitData {
  const database = new DatabaseSync(join(directories.at(-1)!, "collaboration.sqlite"), { readOnly: true });
  try {
    const row = database
      .prepare("SELECT payload FROM collaboration_snapshots WHERE unit_id = ? ORDER BY revision DESC LIMIT 1")
      .get(unitId) as { readonly payload: Uint8Array } | undefined;
    if (!row) throw new Error("The imported Unit has no stored snapshot.");
    return transformSnapshotToPdfData(decode(row.payload) as never) as IPdfUnitData;
  } finally {
    database.close();
  }
}

/** A one-page PDF that draws a 2x2 RGB image, built here so no binary fixture is needed. */
function pdfWithImage(): Buffer {
  const pixels = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]);
  const content = "q 144 0 0 144 72 600 cm /Im1 Do Q";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    null,
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let length = parts[0]!.length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const body = object === null
      ? Buffer.concat([
          Buffer.from(`${index + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`),
          pixels,
          Buffer.from("\nendstream\nendobj\n"),
        ])
      : Buffer.from(`${index + 1} 0 obj\n${object}\nendobj\n`);
    parts.push(body);
    length += body.length;
  });
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(length),
    "%%EOF",
  ].join("\n");
  parts.push(Buffer.from(`${xref}\n`));
  return Buffer.concat(parts);
}

/** The Slide data of the Unit's stored snapshot (Core v3 MessagePack in the collaboration database). */
function storedSlideData(unitId: string): ISlideData {
  const database = new DatabaseSync(join(directories.at(-1)!, "collaboration.sqlite"), { readOnly: true });
  try {
    const row = database
      .prepare("SELECT payload FROM collaboration_snapshots WHERE unit_id = ? ORDER BY revision DESC LIMIT 1")
      .get(unitId) as { readonly payload: Uint8Array } | undefined;
    if (!row) throw new Error("The imported Unit has no stored snapshot.");
    return transformSnapshotToSlideData(decode(row.payload) as never);
  } finally {
    database.close();
  }
}

function listAssets(application: SqliteTestApplication): readonly {
  readonly id: string;
  readonly unit_id: string;
  readonly worktree_id: string | null;
  readonly original_filename: string;
  readonly media_type: string;
}[] {
  return application.database.connection
    .prepare("SELECT id, unit_id, worktree_id, original_filename, media_type FROM univer_assets ORDER BY created_at, id")
    .all() as never;
}

async function uploadExchangeFile(
  origin: string,
  cookie: string,
  file: File,
  options: {
    readonly declaredSize?: number;
    readonly flate?: boolean;
  } = {}
): Promise<{
  readonly response: Response;
  readonly body: { readonly FileId: string };
}> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch(
    `${origin}/universer-api/stream/file/upload?size=${options.declaredSize ?? file.size}&source=1&flate=${options.flate ?? false}`,
    { method: "POST", headers: { cookie }, body: form }
  );
  return {
    response,
    body: (await response.json()) as { readonly FileId: string },
  };
}

async function startTask(
  origin: string,
  cookie: string,
  path: string,
  body: unknown
): Promise<string> {
  const response = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  const result = (await response.json()) as { readonly taskID?: string };
  expect(result.taskID).toEqual(expect.any(String));
  return result.taskID!;
}

async function expectTaskStart(
  origin: string,
  cookie: string,
  path: string,
  body: unknown,
  expectedStatus: number
): Promise<void> {
  const response = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(expectedStatus);
}

interface TaskResponse {
  readonly error: { readonly code: number; readonly message: string };
  readonly status: string;
  readonly import?: {
    readonly outputType: number;
    readonly unitID: string;
    readonly jsonID: string;
  };
  readonly export?: { readonly fileID: string; readonly fileUrl: string };
}

async function waitForTask(
  origin: string,
  cookie: string,
  taskId: string
): Promise<TaskResponse> {
  // The first export in a process boots the runtime worker pool.
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const response = await fetch(
      `${origin}/universer-api/exchange/task/${taskId}`,
      { headers: { cookie } }
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as TaskResponse;
    if (body.status !== "pending") return body;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Exchange task ${taskId} did not finish.`);
}

async function downloadArtifact(
  origin: string,
  cookie: string,
  fileId: string
): Promise<Buffer> {
  const signed = await fetch(
    `${origin}/universer-api/file/${fileId}/sign-url`,
    { headers: { cookie } }
  );
  expect(signed.status).toBe(200);
  const body = (await signed.json()) as { readonly url: string };
  const content = await fetch(`${origin}${body.url}`, {
    headers: { cookie },
  });
  expect(content.status).toBe(200);
  return Buffer.from(await content.arrayBuffer());
}

function count(application: SqliteTestApplication, table: string): number {
  return (
    application.database.connection
      .prepare(`SELECT COUNT(*) AS count FROM ${table}`)
      .get() as { readonly count: number }
  ).count;
}

function listen(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
