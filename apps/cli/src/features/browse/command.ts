import { Command } from "commander";
import {
  browseUrl,
  wrapHandoffUrl,
  type WorkspaceClaimLink,
  type WorkspaceIssueFeature,
  type WorkspaceSpaceFeature,
  type WorkspaceSubject,
  type WorkspaceWorktreeFeature,
} from "@univerjs/univer-workspace-client-core/product";
import { emit, executeCommand, jsonFieldsOption, type JsonFieldsOption } from "../../command.js";
import { REPO_OPTION, type RepoContext } from "../../repo-context.js";

/** Prints a Browser URL; it never opens a browser. */
export function createBrowseCommand(deps: {
  readonly caller?: () => Promise<WorkspaceSubject>;
  readonly context: RepoContext;
  readonly handoffClaim?: () => Promise<WorkspaceClaimLink>;
  readonly issues: WorkspaceIssueFeature;
  readonly origin: () => Promise<string>;
  readonly spaces?: Pick<WorkspaceSpaceFeature, "list">;
  readonly worktrees: WorkspaceWorktreeFeature;
}): Command {
  const { caller, context, handoffClaim, issues, origin, spaces, worktrees } = deps;
  const command = new Command("browse")
    .description("Print the Browser URL of a repository, Issue or pull request (it does not open a browser)")
    .argument("[number]", "Issue or pull request number, or a Worktree ID")
    .option(...REPO_OPTION)
    .option("--unit <id>", "open this file inside the pull request")
    .addOption(jsonFieldsOption(["url"]))
    .action(async (argument: string | undefined, options: JsonFieldsOption & { repo?: string; unit?: string }) => {
      const result = await executeCommand(command, async () => {
        const resolved = await browseUrl(
          {
            issues,
            origin,
            pullSpaceId: (worktree) => context.pullSpaceId(worktree),
            repo: () => context.repo(options.repo),
            worktrees,
          },
          {
            ...(argument === undefined ? {} : { argument }),
            ...(options.unit === undefined ? {} : { unit: options.unit }),
          },
        );
        if (caller !== undefined && handoffClaim !== undefined && isSpaceOrNodeUrl(resolved.url)) {
          const subject = await caller();
          if (subject.kind === "agent" && !subject.claimed) {
            const baseOrigin = await origin();
            const spaceId = exactSpaceId(resolved.url);
            const canWrap =
              spaceId === undefined ||
              spaces === undefined ||
              (await spaces.list()).some((space) => space.id === spaceId && space.owner?.id === subject.id);
            if (canWrap) {
              return { url: wrapHandoffUrl((await handoffClaim()).claimUrl, baseOrigin, resolved.url) };
            }
          }
        }
        return resolved;
      });
      emit(command, options, result, result.url);
    });
  return command;
}

function isSpaceOrNodeUrl(rawUrl: string): boolean {
  const segments = new URL(rawUrl).pathname.split("/").filter((segment) => segment !== "");
  return (segments[0] === "spaces" || segments[0] === "nodes") && segments.length === 2;
}

function exactSpaceId(rawUrl: string): string | undefined {
  const segments = new URL(rawUrl).pathname.split("/").filter((segment) => segment !== "");
  return segments[0] === "spaces" && segments.length === 2 ? decodeURIComponent(segments[1]!) : undefined;
}
