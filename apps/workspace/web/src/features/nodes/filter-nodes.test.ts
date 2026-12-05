import { describe, expect, it } from "vitest";
import type { components } from "../../../../generated/http/schema.js";
import { displayNodeName, filterNodes, isHtmlViewNode, sortNodes } from "./filter-nodes";

type Node = components["schemas"]["NodePage"]["nodes"][number];

function makeNode(partial: {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
  readonly resource: Node["resource"];
}): Node {
  return {
    id: partial.id,
    spaceId: "space-1",
    parentNodeId: null,
    name: partial.name,
    resource: partial.resource,
    hasChildren: false,
    updatedAt: partial.updatedAt,
    accessRole: "owner",
    capabilities: {
      browseChildren: partial.resource === null,
      createChildren: partial.resource === null,
      rename: true,
      move: true,
      trash: true,
      share: true,
    },
  };
}

describe("filter-nodes", () => {
  const folderB = makeNode({
    id: "f-b",
    name: "Beta",
    updatedAt: "2026-01-01T00:00:00Z",
    resource: null,
  });
  const folderA = makeNode({
    id: "f-a",
    name: "Alpha",
    updatedAt: "2026-01-03T00:00:00Z",
    resource: null,
  });
  const doc = makeNode({
    id: "n-doc",
    name: "Spec",
    updatedAt: "2026-01-05T00:00:00Z",
    resource: {
      id: "r-1",
      kind: "univer",
      unitId: "u-1",
      unitType: "doc",
      capabilities: { openContent: true, editContent: true, downloadContent: true },
    },
  });
  const htmlApp = makeNode({
    id: "n-html",
    name: "Sales Dashboard.univer.html",
    updatedAt: "2026-01-04T00:00:00Z",
    resource: {
      id: "r-2",
      kind: "blob",
      mediaType: "text/html",
      byteSize: 1024,
      availability: "ready",
      capabilities: { openContent: true, editContent: true, downloadContent: true },
    },
  });
  const pdfBlob = makeNode({
    id: "n-blob",
    name: "handbook.pdf",
    updatedAt: "2026-01-02T00:00:00Z",
    resource: {
      id: "r-3",
      kind: "blob",
      mediaType: "application/pdf",
      byteSize: 2048,
      availability: "ready",
      capabilities: { openContent: true, editContent: false, downloadContent: true },
    },
  });

  const all = [doc, folderB, htmlApp, folderA, pdfBlob];

  it("identifies HTML view nodes and strips the technical suffix for display", () => {
    expect(isHtmlViewNode(htmlApp)).toBe(true);
    expect(displayNodeName(htmlApp)).toBe("Sales Dashboard");
    expect(isHtmlViewNode(pdfBlob)).toBe(false);
    expect(displayNodeName(pdfBlob)).toBe("handbook.pdf");
  });

  it("separates HTML view apps from generic blob files when filtering", () => {
    expect(filterNodes(all, "html", "").map((n) => n.id)).toEqual(["n-html"]);
    expect(filterNodes(all, "blob", "").map((n) => n.id)).toEqual(["n-blob"]);
    expect(filterNodes(all, "group", "").map((n) => n.id)).toEqual(["f-b", "f-a"]);
    expect(filterNodes(all, "all", "sales dashboard").map((n) => n.id)).toEqual(["n-html"]);
  });

  it("keeps folders ahead of files while sorting by modified time or name", () => {
    expect(sortNodes(all, "modified-desc", "en-US").map((n) => n.id)).toEqual([
      "f-a",
      "f-b",
      "n-doc",
      "n-html",
      "n-blob",
    ]);
    expect(sortNodes(all, "name-asc", "en-US").map((n) => n.id)).toEqual([
      "f-a",
      "f-b",
      "n-blob",
      "n-html",
      "n-doc",
    ]);
    expect(sortNodes(all, "name-desc", "en-US").map((n) => n.id)).toEqual([
      "f-b",
      "f-a",
      "n-doc",
      "n-html",
      "n-blob",
    ]);
  });
});
