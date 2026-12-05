import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { spaceQueryOptions } from "../../features/spaces";
import { useI18n } from "../../shared/i18n";
import { buttonVariants } from "../../shared/ui";
import { cn } from "../../shared/utils/cn";
import { WorkspaceHeaderActions } from "../workspace-layout";
import { SpaceVisibilityBadge } from "./space-visibility-badge";

export type WikiSpaceSettingsTab = "general" | "members" | "more";

type SettingsNavItem =
  | {
      readonly section: "general" | "more";
      readonly label: string;
      readonly to: "/spaces/$spaceId/settings";
      readonly search: { readonly section?: "more" };
    }
  | {
      readonly section: "members";
      readonly label: string;
      readonly to: "/spaces/$spaceId/members";
      readonly search?: undefined;
    };

export function WikiSpaceSettingsLayout({
  spaceId,
  current,
  children,
}: {
  readonly spaceId: string;
  readonly current: WikiSpaceSettingsTab;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const spaceQuery = useQuery(spaceQueryOptions(spaceId));
  const space = spaceQuery.data;

  if (!space) return null;

  const canEditSpace = space.capabilities.renameSpace;
  const canDeleteSpace = space.type === "team" && space.capabilities.deleteSpace;
  const showMembers = space.type === "team";
  const showVisibilityBadge = space.type === "team" || space.publicRead;

  const navItems: readonly SettingsNavItem[] = [
    ...(canEditSpace || current === "general"
      ? [
          {
            section: "general" as const,
            label: t("settingsGeneral"),
            to: "/spaces/$spaceId/settings" as const,
            search: {},
          },
        ]
      : []),
    ...(showMembers
      ? [
          {
            section: "members" as const,
            label: t("members"),
            to: "/spaces/$spaceId/members" as const,
          },
        ]
      : []),
    ...(canDeleteSpace || current === "more"
      ? [
          {
            section: "more" as const,
            label: t("settingsMore"),
            to: "/spaces/$spaceId/settings" as const,
            search: { section: "more" as const },
          },
        ]
      : []),
  ];

  // Show the section bar only when the user has more than one reachable settings section.
  const showTabs = navItems.length > 1;

  return (
    <>
      <WorkspaceHeaderActions>
        {showVisibilityBadge ? (
          <SpaceVisibilityBadge publicRead={space.publicRead} className="max-[720px]:hidden" />
        ) : null}
        <Link
          to="/spaces/$spaceId"
          params={{ spaceId }}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline")}
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>{t("openSpaceFiles")}</span>
        </Link>
      </WorkspaceHeaderActions>

      {/* Fixed full-width tab strip aligned with the top header left edge (pl-6 / px-3). */}
      {showTabs ? (
        <nav
          aria-label={t("spaceManagement")}
          className="flex h-11 shrink-0 items-end gap-6 border-b border-border bg-background px-6 max-[720px]:px-3"
        >
          {navItems.map((item) => {
            const active = current === item.section;
            const linkClass = cn(
              "relative -mb-px inline-flex h-10 items-center gap-1.5 border-b-2 text-[13.5px] no-underline transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
              active
                ? "border-brand-600 font-medium text-brand-700"
                : "border-transparent text-muted-foreground hover:text-foreground",
            );
            return item.to === "/spaces/$spaceId/settings" ? (
              <Link
                key={item.section}
                to="/spaces/$spaceId/settings"
                params={{ spaceId }}
                search={item.search}
                aria-current={active ? "page" : undefined}
                className={linkClass}
              >
                {item.label}
              </Link>
            ) : (
              <Link
                key={item.section}
                to="/spaces/$spaceId/members"
                params={{ spaceId }}
                aria-current={active ? "page" : undefined}
                className={linkClass}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {/* Left-aligned content pane aligned with the header and tabs, with stable scrollbar gutter. */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-background [scrollbar-gutter:stable]">
        <div className="max-w-[760px] px-6 py-6 max-[720px]:px-3 max-[720px]:py-4">
          {children}
        </div>
      </div>
    </>
  );
}
