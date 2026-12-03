import type { FolderPageProps } from "../../page.types";
import { useQuery } from "@tanstack/react-query";
import { NodeBrowser, nodeChildrenQueryOptions } from "../../../features/nodes";
import { WorkspaceHeaderContent, WorkspaceHeaderSearch } from "../../workspace-layout";
import { useI18n } from "../../../shared/i18n";

export function WikiFolderPage({ detail, searchQuery, onSearchChange }: FolderPageProps) {
  const { node } = detail;
  const children = useQuery({
    ...nodeChildrenQueryOptions(node.id),
    enabled: node.capabilities.browseChildren,
  });
  const { t } = useI18n();
  return (
    <>
      <WorkspaceHeaderContent>
        <WorkspaceHeaderSearch placeholder={t("searchNodes")} value={searchQuery} onChange={onSearchChange} />
      </WorkspaceHeaderContent>
      {children.data ? (
        <NodeBrowser
          key={node.id}
          page={children.data}
          searchQuery={searchQuery}
          onClearSearch={() => onSearchChange("")}
        />
      ) : null}
    </>
  );
}
