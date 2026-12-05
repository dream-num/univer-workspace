import { describe, expect, it } from "vitest";
import { canMoveNodeToDestination } from "./move-node-dialog";

describe("canMoveNodeToDestination", () => {
  it("allows moving into a writable folder or space root", () => {
    expect(
      canMoveNodeToDestination({
        movingNodeId: "node-1",
        currentParentNodeId: "folder-a",
        targetParentNodeId: null,
        targetAncestorIds: [],
        canCreateInTarget: true,
      }),
    ).toBe(true);

    expect(
      canMoveNodeToDestination({
        movingNodeId: "node-1",
        currentParentNodeId: null,
        targetParentNodeId: "folder-b",
        targetAncestorIds: [],
        canCreateInTarget: true,
      }),
    ).toBe(true);
  });

  it("rejects moving into itself, its current parent, its descendants, or read-only targets", () => {
    expect(
      canMoveNodeToDestination({
        movingNodeId: "folder-a",
        currentParentNodeId: null,
        targetParentNodeId: "folder-a",
        targetAncestorIds: [],
        canCreateInTarget: true,
      }),
    ).toBe(false);

    expect(
      canMoveNodeToDestination({
        movingNodeId: "node-1",
        currentParentNodeId: "folder-a",
        targetParentNodeId: "folder-a",
        targetAncestorIds: [],
        canCreateInTarget: true,
      }),
    ).toBe(false);

    expect(
      canMoveNodeToDestination({
        movingNodeId: "folder-a",
        currentParentNodeId: null,
        targetParentNodeId: "folder-child",
        targetAncestorIds: ["folder-a"],
        canCreateInTarget: true,
      }),
    ).toBe(false);

    expect(
      canMoveNodeToDestination({
        movingNodeId: "node-1",
        currentParentNodeId: null,
        targetParentNodeId: "folder-ro",
        targetAncestorIds: [],
        canCreateInTarget: false,
      }),
    ).toBe(false);
  });
});
