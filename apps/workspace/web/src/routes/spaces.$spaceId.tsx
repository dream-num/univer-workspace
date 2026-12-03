import { useModeDefinition } from "../modes/registry";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { ResourceUnavailablePage, isResourceUnavailableError, spaceNodesQueryOptions } from "../features/nodes";
import { redirectToLogin, sessionQueryOptions } from "../features/auth";
import { ensureSpace } from "../features/spaces";

export const Route = createFileRoute("/spaces/$spaceId")({
  loader: async ({ context, params, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQueryOptions);
    try {
      await Promise.all([
        session.authenticated ? ensureSpace(context.queryClient, params.spaceId) : undefined,
        context.queryClient.ensureQueryData(spaceNodesQueryOptions(params.spaceId)),
      ]);
    } catch (error) {
      if (isResourceUnavailableError(error)) {
        if (!session.authenticated) redirectToLogin(location.href);
        throw notFound();
      }
      throw error;
    }
  },
  notFoundComponent: ResourceUnavailablePage,
  component: SpaceNodePage,
});

function SpaceNodePage() {
  const { spaceId } = Route.useParams();
  const { pages } = useModeDefinition();
  return <pages.space spaceId={spaceId} />;
}
