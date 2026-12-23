import {
  pullSpaceId,
  resolveItemTarget,
  resolveRepoOrFork,
  workspaceError,
  type ItemTarget,
  type ResolvedWorkspaceRepo,
  type WorkspaceFork,
  type WorkspaceForkFeature,
  type WorkspaceSpaceFeature,
  type WorkspaceWorktree,
} from "@univerjs/univer-workspace-client-core/product";

export const REPO_OPTION = [
  "-R, --repo <ref>",
  "repository: owner/slug, owner/personal, a unique bare slug from repo list, a Space ID or a Workspace URL (default: $OFFICELAB_REPO)",
] as const;

export class RepoContext {
  public constructor(
    private readonly spaces: Pick<WorkspaceSpaceFeature, "lookup" | "get" | "list">,
    private readonly forks: Pick<WorkspaceForkFeature, "get">,
    private readonly origin: () => Promise<string>,
    private readonly env: NodeJS.ProcessEnv,
  ) {}

  /** A repository. A fork address is refused: a fork has no Trunk of its own to write to. */
  public async repo(option: string | undefined): Promise<ResolvedWorkspaceRepo> {
    const resolved = await this.repoOrFork(option);
    if (!("fork" in resolved)) return resolved;
    const { fork } = resolved;
    const upstream = fork.upstream?.fullName ?? fork.upstream?.id ?? "its upstream";
    const pull = fork.worktree?.number == null ? "" : `, and its pull request is #${String(fork.worktree.number)} in ${upstream}`;
    throw workspaceError(
      "workspace-argument-invalid",
      `${fork.fullName} is a fork of ${upstream}, not a repository. Pass it as --worktree to read and write its files and list them with \`officelab space browse ${fork.fullName}\`${pull}.`,
      { fork: fork.fullName, upstream },
    );
  }

  public async repoOrFork(
    option: string | undefined,
  ): Promise<ResolvedWorkspaceRepo | { readonly fork: WorkspaceFork }> {
    const text = option ?? nonEmpty(this.env["OFFICELAB_REPO"]);
    if (text === undefined) {
      throw workspaceError(
        "workspace-argument-invalid",
        "A repository is required: pass -R owner/slug or set OFFICELAB_REPO.",
      );
    }
    return await resolveRepoOrFork(this.spaces, this.forks, text, await this.origin());
  }

  /**
   * An issue or pull request argument: `12`, `#12`, a Browser URL, or (pull requests only) a
   * Worktree ID. A number needs a repository; a URL carries its own.
   */
  public async item(
    argument: string,
    repoOption: string | undefined,
    kind: "issue" | "pr",
  ): Promise<ItemTarget> {
    return await resolveItemTarget(argument, kind, this.origin, () => this.repo(repoOption));
  }

  public async pullSpaceId(worktree: WorkspaceWorktree, resolvedSpaceId?: string): Promise<string | undefined> {
    return await pullSpaceId(this.spaces, worktree, resolvedSpaceId);
  }
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}
