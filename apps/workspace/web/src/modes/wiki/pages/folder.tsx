import type { FolderPageProps } from "../../page.types";
import { useQuery } from "@tanstack/react-query";
import { NodeBrowser, nodeChildrenQueryOptions } from "../../../features/nodes";

export function WikiFolderPage({ detail, searchQuery, onSearchChange }: FolderPageProps) {
  const { node } = detail;
  const children = useQuery({
    ...nodeChildrenQueryOptions(node.id),
    enabled: node.capabilities.browseChildren,
  });
  return children.data ? (
    <NodeBrowser
      key={node.id}
      page={children.data}
      searchQuery={searchQuery}
      onSearchChange={onSearchChange}
    />
  ) : null;
}
