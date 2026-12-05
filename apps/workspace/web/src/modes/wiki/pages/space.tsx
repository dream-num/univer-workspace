import type { SpacePageProps } from "../../page.types";
import { Settings, Users } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { NodeBrowser, spaceNodesQueryOptions } from "../../../features/nodes";
import { sessionQueryOptions } from "../../../features/auth";
import { spaceQueryOptions } from "../../../features/spaces";
import { useI18n } from "../../../shared/i18n";
import { buttonVariants } from "../../../shared/ui";
import { cn } from "../../../shared/utils/cn";
import { WorkspaceHeaderActions } from "../../workspace-layout";
import { SpaceVisibilityBadge } from "../space-visibility-badge";

export function WikiSpacePage({ spaceId }: SpacePageProps) {
  const query = useQuery(spaceNodesQueryOptions(spaceId));
  const session = useQuery(sessionQueryOptions);
  const spaces = useQuery({
    ...spaceQueryOptions(spaceId),
    enabled: session.data?.authenticated === true,
  });
  const [searchQuery, setSearchQuery] = useState("");
  const { t } = useI18n();
  const space = session.data?.authenticated ? spaces.data : undefined;

  if (!query.data) return null;

  const showMembers = space?.type === "team";
  const showSettings = Boolean(space?.capabilities.renameSpace);
  const showVisibilityBadge = Boolean(space && (space.type === "team" || space.publicRead));

  return (
    <>
      {space && (showVisibilityBadge || showMembers || showSettings) ? (
        <WorkspaceHeaderActions>
          {showVisibilityBadge ? (
            <SpaceVisibilityBadge publicRead={space.publicRead} className="max-[720px]:hidden" />
          ) : null}
          {showMembers ? (
            <Link
              to="/spaces/$spaceId/members"
              params={{ spaceId }}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline")}
            >
              <Users aria-hidden="true" />
              <span className="max-[720px]:hidden">{t("members")}</span>
            </Link>
          ) : null}
          {showSettings ? (
            <Link
              to="/spaces/$spaceId/settings"
              params={{ spaceId }}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline")}
            >
              <Settings aria-hidden="true" />
              <span className="max-[720px]:hidden">{t("spaceSettings")}</span>
            </Link>
          ) : null}
        </WorkspaceHeaderActions>
      ) : null}

      <div className="flex h-full min-h-0 flex-col bg-background">
        {space?.description ? (
          <p className="m-0 shrink-0 border-b border-border/60 bg-surface/20 px-6 py-2.5 text-[13px] leading-5 text-muted-foreground max-[720px]:px-4">
            {space.description}
          </p>
        ) : null}

        <NodeBrowser
          key={spaceId}
          className="min-h-0 flex-1"
          page={query.data}
          canCreateAtRoot={space?.capabilities.createAtRoot ?? false}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
      </div>
    </>
  );
}
