import { createFileRoute } from "@tanstack/react-router";
import { requireAuthenticatedSession } from "../../features/auth";
import { useModeDefinition } from "../../modes/registry";

export const Route = createFileRoute("/_workspace/recent")({
  validateSearch: (search: Readonly<Record<string, unknown>>) => ({
    ...(search.tab === "sessions" ? { tab: "sessions" as const } : {}),
    ...(typeof search.q === "string" && search.q ? { q: search.q.slice(0, 200) } : {}),
  }),
  loader: ({ context, location }) =>
    requireAuthenticatedSession(context.queryClient, location.href),
  component: RecentPage,
});

function RecentPage() {
  const { pages } = useModeDefinition();
  return <pages.recent {...Route.useSearch()} />;
}
