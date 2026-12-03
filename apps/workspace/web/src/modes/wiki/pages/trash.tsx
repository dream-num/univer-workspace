import type { SpaceSettingsPageProps } from "../../page.types";
import { useState } from "react";
import { TrashList } from "../../../features/trash";
import { useI18n } from "../../../shared/i18n";
import { WorkspaceHeaderContent, WorkspaceHeaderSearch } from "../../workspace-layout";

export function WikiSpaceTrashPage({ spaceId }: SpaceSettingsPageProps) {
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState("");
  return (
    <>
      <WorkspaceHeaderContent>
        <WorkspaceHeaderSearch placeholder={t("searchTrash")} value={searchQuery} onChange={setSearchQuery} />
      </WorkspaceHeaderContent>
      <TrashList presentation="standard" spaceId={spaceId} searchQuery={searchQuery} />
    </>
  );
}
