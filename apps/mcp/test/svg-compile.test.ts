import { expect, it, vi } from "vitest";
import { zipSync } from "fflate";
import { WorkspaceContentSource } from "@univerjs/univer-workspace-client-core";
import { WorkspaceHttp } from "@univerjs/univer-workspace-client-core/product";
import { svgCompile } from "../src/executor/ops/svg-compile.js";
import { svgCompileInput, opSpecs } from "../src/shared/executor-protocol.js";
import { zeroCost } from "../src/shared/usage.js";
import type { OpContext } from "../src/executor/context.js";
import { compilerSourceLimits } from "../src/executor/source-zip.js";

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect x="10" y="10" width="80" height="40"/><text x="10" y="80">Hello</text></svg>';

function context(fetcher = vi.fn<typeof fetch>()): OpContext {
  const http = new WorkspaceHttp({
    origin: "http://workspace.test",
    cookie: "workspace_session=test",
    role: "client",
    fetcher,
  });
  const source = new WorkspaceContentSource(http);
  vi.spyOn(source, "resolveEditableRuntimeTarget").mockResolvedValue({
    origin: http.origin,
    unitId: "slide",
    unitType: "slide",
    revision: 1,
    scope: { kind: "worktree", worktreeId: "wt" },
  });
  return {
    userId: "owner",
    requestId: "compiler",
    signal: AbortSignal.timeout(30000),
    transportOrigin: http.origin,
    http: () => http,
    source: () => source,
    usage: { executor: "none", cost: { ...zeroCost } },
    runtime: { executeRead: vi.fn(), executeAndCommit: vi.fn(), exportUnitData: vi.fn() },
  };
}

it("validates SVG target modes and page/add options", () => {
  expect(svgCompileInput.safeParse({ svg, page: 1, add: true }).success).toBe(true);
  for (const input of [
    { svg, add: true },
    { svg, page: 0 },
    { svg, worktreeId: "wt" },
    { svg, apply: true, page: 1, unitId: "slide" },
  ])
    expect(svgCompileInput.safeParse(input).success).toBe(false);
  expect(
    opSpecs["svg.compile"].effectFor?.({
      svg,
      apply: true,
      page: 1,
      unitId: "slide",
      worktreeId: "wt",
    }),
  ).toBe("write");
});

it("enforces ZIP entry and size caps for SVG assets", async () => {
  const bytes = zipSync({ "large.bin": new Uint8Array(compilerSourceLimits.fileBytes + 1) });
  await expect(svgCompile(context(), { svg, estimateTextSize: true }, bytes)).rejects.toMatchObject(
    { code: "workspace-argument-invalid" },
  );
});

it("retains the CLI estimation lint when estimation is requested", async () => {
  const ctx = context();
  const result = await svgCompile(ctx, { svg, estimateTextSize: true }, new Uint8Array());
  expect(result.output).toMatchObject({
    textMeasure: "builtin-estimate",
    lints: [expect.stringContaining("estimation")],
  });
  expect(ctx.usage).toEqual({ executor: "none", cost: { ...zeroCost } });
});

it("maps SVG facade input errors without an internal error", async () => {
  await expect(
    svgCompile(
      context(),
      { svg: "<svg><foreignObject/></svg>", estimateTextSize: true },
      new Uint8Array(),
    ),
  ).rejects.toMatchObject({ code: "workspace-svg-invalid" });
});

it.each([false, true])(
  "applies page 1 with add=%s through the bound runtime and counts its commit",
  async (add) => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        worktree: {
          id: "wt",
          name: "Draft",
          description: "",
          state: "draft",
          createdAt: 1,
          updatedAt: 1,
          units: [],
          sourceSpaceId: "space",
        },
      }),
    );
    const ctx = context(fetcher);
    vi.mocked(ctx.runtime.executeAndCommit).mockResolvedValue({
      committed: true,
      revision: 2,
      status: "committed",
      value: null,
    });
    const result = await svgCompile(
      ctx,
      { svg, estimateTextSize: true, apply: true, page: 1, add, worktreeId: "wt", unitId: "slide" },
      new Uint8Array(),
    );
    expect(result.output).toMatchObject({
      mode: add ? "add" : "replace",
      page: 1,
      applied: { committed: true, revision: 2 },
    });
    expect(ctx.runtime.executeAndCommit).toHaveBeenCalledWith({
      target: expect.objectContaining({ unitType: "slide" }),
      code: expect.stringContaining("insertShape"),
    });
    expect(ctx.usage.cost.committed_revisions).toBe(1);
  },
);

it("preserves slash-separated prose while redacting absolute job paths", async () => {
  const { conversionError, rewriteJobPaths } = await import("../src/executor/jobs/errors.js");
  const cases: [string, string][] = [
    ["expected xlsx / docx", "expected xlsx / docx"],
    ["width 1 / 2", "width 1 / 2"],
    ["failed at /tmp/x/y", "failed at [path]"],
    ["failed at /private/var/folders/secret/file.md", "failed at [path]"],
    ["failed at /tmp/private path/file.md", "failed at [path]"],
  ];
  for (const [text, expected] of cases) {
    expect(conversionError("INVALID_ARGUMENT", text).message).toBe(expected);
    expect(rewriteJobPaths({ message: text }, [])).toEqual({ message: expected });
  }
});
