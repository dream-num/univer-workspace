import type { SpaceSettingsPageProps } from "../../page.types";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TeamMemberManager } from "../../../features/permissions";
import { spaceQueryOptions } from "../../../features/spaces";
import { WikiSpaceSettingsLayout } from "../wiki-space-settings-layout";

export function WikiTeamMembersPage({ spaceId }: SpaceSettingsPageProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const spaces = useQuery(spaceQueryOptions(spaceId));
  const space = spaces.data;
  if (!space || space.type !== "team") return null;
  return (
    <WikiSpaceSettingsLayout spaceId={spaceId} current="members">
      <div className="pb-12">
        <TeamMemberManager
          presentation="standard"
          spaceId={spaceId}
          spaceName={space.name}
          canManage={space.capabilities.manageMembers}
          actorRole={space.accessRole}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
      </div>
    </WikiSpaceSettingsLayout>
  );
}
