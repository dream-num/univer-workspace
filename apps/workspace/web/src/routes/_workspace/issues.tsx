import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { requireAuthenticatedSession } from "../../features/auth";
import { filtersFromSearch, searchFromFilters, validateIssueSearch } from "../../features/issues/issue-search";
import type { IssueFilters } from "../../features/issues/issues.queries";
import { mySpacesQueryOptions } from "../../features/spaces";
import { useModeDefinition } from "../../modes/registry";

export const Route = createFileRoute("/_workspace/issues")({
  validateSearch: validateIssueSearch,
  loader: async ({ context, location }) => {
    await requireAuthenticatedSession(context.queryClient, location.href);
    await context.queryClient.ensureQueryData(mySpacesQueryOptions);
  },
  component: MyIssuesPage,
});

function MyIssuesPage() {
  const { pages } = useModeDefinition();
  const search = Route.useSearch();
  const navigate = useNavigate();
  return (
    <pages.issueList
      filters={filtersFromSearch(search)}
      onFiltersChange={(filters: IssueFilters) =>
        void navigate({ to: "/issues", search: searchFromFilters(filters), replace: true })
      }
    />
  );
}
