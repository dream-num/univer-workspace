import type { SpaceSettingsPageProps } from "../../page.types";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TeamMemberManager } from "../../../features/permissions";
import { spaceQueryOptions } from "../../../features/spaces";
import { useI18n } from "../../../shared/i18n";
import { WorkspaceHeaderContent, WorkspaceHeaderSearch } from "../../workspace-layout";

export function WikiTeamMembersPage({ spaceId }: SpaceSettingsPageProps) {
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState("");
  const spaces = useQuery(spaceQueryOptions(spaceId));
  const space = spaces.data;
  if (!space || space.type !== "team") return null;
  return (
    <>
      <WorkspaceHeaderContent>
        <WorkspaceHeaderSearch placeholder={t("searchMembers")} value={searchQuery} onChange={setSearchQuery} />
      </WorkspaceHeaderContent>
      <TeamMemberManager
        presentation="standard"
        spaceId={spaceId}
        spaceName={space.name}
        canManage={space.capabilities.manageMembers}
        actorRole={space.accessRole}
        searchQuery={searchQuery}
      />
    </>
  );
}
