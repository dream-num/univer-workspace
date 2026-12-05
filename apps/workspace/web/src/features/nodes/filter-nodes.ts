import { isHtmlViewFilename } from "@univerjs-labs/html-view";
import type { components } from "../../../../generated/http/schema.js";

type Node = components["schemas"]["NodePage"]["nodes"][number];
export type NodeFilter = "all" | "group" | "blob" | "html" | components["schemas"]["UnitType"];
export type NodeSort = "modified-desc" | "modified-asc" | "name-asc" | "name-desc";

const HTML_VIEW_SUFFIX = /\.univer\.html$/i;

export function isHtmlViewNode(node: {
  readonly name: string;
  readonly resource: components["schemas"]["ResourceSummary"] | null;
}): boolean {
  return node.resource?.kind === "blob" && isHtmlViewFilename(node.name);
}

export function displayNodeName(node: {
  readonly name: string;
  readonly resource: components["schemas"]["ResourceSummary"] | null;
}): string {
  if (!isHtmlViewNode(node)) return node.name;
  const stripped = node.name.replace(HTML_VIEW_SUFFIX, "").trim();
  return stripped || node.name;
}

export function matchesResourceFilter(
  node: { readonly name: string; readonly resource: components["schemas"]["ResourceSummary"] | null },
  typeFilter: NodeFilter,
): boolean {
  if (typeFilter === "all") return true;
  if (typeFilter === "group") return node.resource === null;
  if (typeFilter === "html") return isHtmlViewNode(node);
  if (typeFilter === "blob") return node.resource?.kind === "blob" && !isHtmlViewNode(node);
  return node.resource?.kind === "univer" && node.resource.unitType === typeFilter;
}

export function filterNodes(
  nodes: readonly Node[],
  typeFilter: NodeFilter,
  normalizedSearch: string,
) {
  return nodes.filter((node) => {
    const matchesType = matchesResourceFilter(node, typeFilter);
    const matchesSearch =
      !normalizedSearch ||
      node.name.toLocaleLowerCase().includes(normalizedSearch) ||
      displayNodeName(node).toLocaleLowerCase().includes(normalizedSearch);
    return matchesType && matchesSearch;
  });
}

export function sortNodes(nodes: readonly Node[], sort: NodeSort, locale = "zh-CN"): Node[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  return [...nodes].sort((a, b) => {
    // Keep folders grouped ahead of files so hierarchy stays scannable.
    const folderOrder = Number(b.resource === null) - Number(a.resource === null);
    if (folderOrder !== 0) return folderOrder;
    if (sort === "name-asc") return collator.compare(displayNodeName(a), displayNodeName(b));
    if (sort === "name-desc") return collator.compare(displayNodeName(b), displayNodeName(a));
    const timeA = Date.parse(a.updatedAt) || 0;
    const timeB = Date.parse(b.updatedAt) || 0;
    if (sort === "modified-asc") return timeA - timeB || collator.compare(a.name, b.name);
    return timeB - timeA || collator.compare(a.name, b.name);
  });
}
