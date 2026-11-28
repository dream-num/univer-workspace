import { compileTypstTool } from "./files/compile-typst.js";
import { compileSvgTool } from "./files/compile-svg.js";
import { printPdfTool } from "./files/print-pdf.js";
import { lintTool } from "./files/lint.js";
import { compileMarkdownTool } from "./files/compile-markdown.js";
import { exportMarkdownTool } from "./files/export-markdown.js";
import { fileUploadCreateTool } from "./core/file-upload-create.js";
import { blobUploadTool } from "./files/blob-upload.js";
import { blobDownloadTool } from "./files/blob-download.js";
import { blobReplaceTool } from "./files/blob-replace.js";
import { htmlViewStylesTool } from "./core/html-view-styles.js";
import { htmlViewDraftGetTool } from "./core/html-view-draft-get.js";
import { htmlViewSaveTool } from "./core/html-view-save.js";
import { htmlViewReadTool } from "./core/html-view-read.js";
import { assetDownloadTool } from "./files/asset-download.js";
import { executeTool } from "./core/execute.js";
import { importTool } from "./core/import.js";
import { jobGetTool } from "./core/job-get.js";
import { exportTool } from "./core/export.js";
import { outlineTool } from "./core/outline.js";
import { readTool } from "./core/read.js";
import { findTool } from "./core/find.js";
import { inspectTool } from "./core/inspect.js";
import { screenshotTool } from "./core/screenshot.js";
import { claimedAgentWhoamiTool, unclaimedAgentWhoamiTool, whoamiTool } from "./core/whoami.js";
import { repoListTool } from "./core/repo-list.js";
import { repoViewTool } from "./core/repo-view.js";
import { forkCreateTool } from "./core/fork-create.js";
import { forkListTool } from "./core/fork-list.js";
import { forkViewTool } from "./core/fork-view.js";
import { forkDeleteTool } from "./core/fork-delete.js";
import { issueCommentTool } from "./core/issue-comment.js";
import { issueCreateTool } from "./core/issue-create.js";
import { issueEditTool } from "./core/issue-edit.js";
import { issueListTool } from "./core/issue-list.js";
import { issueSetStateTool } from "./core/issue-set-state.js";
import { issueVerdictTool } from "./core/issue-verdict.js";
import { issueViewTool } from "./core/issue-view.js";
import { prListTool } from "./core/pr-list.js";
import { prViewTool } from "./core/pr-view.js";
import { prCreateTool } from "./core/pr-create.js";
import { prEditTool } from "./core/pr-edit.js";
import { prReadyTool } from "./core/pr-ready.js";
import { prCheckTool } from "./core/pr-check.js";
import { prMergeTool, unclaimedAgentPrMergeTool } from "./core/pr-merge.js";
import { searchTool } from "./core/search.js";
import { browseTool } from "./core/browse.js";
import { spaceBrowseTool } from "./core/space-browse.js";
import { spaceFindTool } from "./core/space-find.js";
import { shareTool } from "./core/share.js";
import { claimTool } from "./core/claim.js";
import { unitListTool } from "./core/unit-list.js";
import { unitAddTool } from "./core/unit-add.js";
import { unitCreateTool } from "./core/unit-create.js";
import { apiFindTool } from "./core/api-find.js";
import { apiShowTool } from "./core/api-show.js";
import { skillSourceReadTool } from "./core/skill-source-read.js";
import { skillDraftCreateTool } from "./core/skill-draft-create.js";
import { skillDraftGetTool } from "./core/skill-draft-get.js";
import { skillsReadTool } from "./core/skills-read.js";
import { blobGetTool } from "./files/blob-get.js";
import { repoCreateTool } from "./admin/repo-create.js";
import { repoEditTool } from "./admin/repo-edit.js";
import { repoMemberListTool } from "./admin/repo-member-list.js";
import { repoMemberWriteTool } from "./admin/repo-member-write.js";
import { labelListTool } from "./admin/label-list.js";
import { labelWriteTool } from "./admin/label-write.js";
import { spaceNodeTool } from "./admin/space-node.js";
import { prDiscardTool } from "./admin/pr-discard.js";
import { prRevertTool } from "./admin/pr-revert.js";
import { resourcesRegistriesTool } from "./admin/resources-registries.js";
import { resourcesFindTool } from "./admin/resources-find.js";
import { resourcesExportTool } from "./admin/resources-export.js";
import type { OpName } from "../../shared/executor-protocol.js";
import type { ToolDefinition, ToolPrincipal } from "./definition.js";

export const tools: readonly ToolDefinition[] = [
  whoamiTool,
  unclaimedAgentWhoamiTool,
  claimedAgentWhoamiTool,
  repoListTool,
  repoViewTool,
  forkCreateTool,
  forkListTool,
  forkViewTool,
  forkDeleteTool,
  issueListTool,
  issueViewTool,
  issueCreateTool,
  issueEditTool,
  issueCommentTool,
  issueSetStateTool,
  issueVerdictTool,
  prListTool,
  prViewTool,
  prCreateTool,
  prEditTool,
  prReadyTool,
  prCheckTool,
  prMergeTool,
  unclaimedAgentPrMergeTool,
  searchTool,
  browseTool,
  spaceBrowseTool,
  spaceFindTool,
  shareTool,
  claimTool,
  unitListTool,
  unitAddTool,
  unitCreateTool,
  fileUploadCreateTool,
  executeTool,
  inspectTool,
  outlineTool,
  readTool,
  findTool,
  screenshotTool,
  importTool,
  exportTool,
  jobGetTool,
  apiFindTool,
  apiShowTool,
  skillsReadTool,
  skillSourceReadTool,
  skillDraftCreateTool,
  skillDraftGetTool,
  htmlViewStylesTool,
  htmlViewSaveTool,
  htmlViewReadTool,
  htmlViewDraftGetTool,
  blobGetTool,
  blobUploadTool,
  blobDownloadTool,
  blobReplaceTool,
  assetDownloadTool,
  compileMarkdownTool,
  exportMarkdownTool,
  compileTypstTool,
  compileSvgTool,
  printPdfTool,
  lintTool,
  repoCreateTool,
  repoEditTool,
  repoMemberListTool,
  repoMemberWriteTool,
  labelListTool,
  labelWriteTool,
  spaceNodeTool,
  prDiscardTool,
  prRevertTool,
  resourcesRegistriesTool,
  resourcesFindTool,
  resourcesExportTool,
];
export const toolsets = ["core", "files", "admin", "all"] as const;

export function selectTools(
  value: string | null,
  operations: ReadonlySet<OpName>,
  principal: ToolPrincipal,
): readonly ToolDefinition[] | undefined {
  const selected = (value ?? "core").split(",");
  if (selected.some((name) => !toolsets.some((valid) => valid === name))) return undefined;
  return tools.filter((tool) => {
    const listedIn = (principal === "human" ? undefined : tool.agentToolsets) ?? [tool.toolset];
    return (
      (tool.principals?.includes(principal) ?? true) &&
      listedIn.some((toolset) => selected.includes("all") || selected.includes(toolset)) &&
      toolAvailable(tool, operations)
    );
  });
}

export function toolAvailable(tool: ToolDefinition, operations: ReadonlySet<OpName>): boolean {
  return (
    (tool.executorOperations ?? []).every((name) => operations.has(name)) &&
    (tool.executorAnyOperations === undefined ||
      tool.executorAnyOperations.some((name) => operations.has(name)))
  );
}
