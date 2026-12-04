import { Copy, Globe2, LockKeyhole, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSetNodeGrant, useRemoveNodeGrant, useSetLinkSharing } from "./permissions.commands";
import { useI18n } from "../../shared/i18n";
import {
  Avatar,
  Button,
  Dialog,
  SearchSelect,
  Select,
  Separator,
  Tooltip,
  toast,
} from "../../shared/ui";
import {
  nodeLinkSharingQueryOptions,
  nodeGrantsQueryOptions,
  userSearchQueryOptions,
} from "./permissions.queries";
import { nodeQueryOptions } from "../nodes/nodes.queries";
import { RoleBadge } from "./role-badge";
import { SourceSheets } from "./source-sheets";

import { defaultSharedView, resourceShareUrl, type ResourceView } from "../resource-view/resource-view";

type ShareRole = "editor" | "viewer";
type UserSummary = { readonly id: string; readonly displayName: string; readonly username: string; readonly avatarUrl?: string | null };

export function ShareDialog(props: {
  readonly node: { readonly id: string; readonly name: string; readonly resource?: { kind: string } | null } | null;
  readonly onClose: () => void;
}) {
  const nodeId = props.node?.id ?? "";
  const defaultView = defaultSharedView(props.node);
  const [view, setView] = useState<ResourceView>(defaultView);
  useEffect(() => setView(defaultView), [nodeId, defaultView]);
  const [search, setSearch] = useState("");
  const [selectedUser, setSelectedUser] = useState<UserSummary | null>(null);
  const [role, setRole] = useState<ShareRole>("viewer");
  const { t } = useI18n();
  const nodeDetail = useQuery({
    ...nodeQueryOptions(nodeId),
    enabled: Boolean(props.node),
  });
  const isTeamSpace = nodeDetail.data?.space?.type === "team";
  const isFolderOrContainer = props.node?.resource === null || Boolean(nodeDetail.data?.node?.hasChildren);
  const grants = useQuery({
    ...nodeGrantsQueryOptions(nodeId),
    enabled: Boolean(props.node) && nodeDetail.isSuccess && !isTeamSpace,
  });
  const linkSharing = useQuery({
    ...nodeLinkSharingQueryOptions(nodeId),
    enabled: Boolean(props.node),
  });
  const users = useQuery(userSearchQueryOptions(isTeamSpace ? "" : search));
  const copyCount = nodeDetail.data?.copyCount ?? 0;

  const grant = useSetNodeGrant();
  const grantCallbacks = {
    onSuccess: () => {
      setSelectedUser(null);
      setSearch("");
      toast.success(t("accessUpdated"));
    },
    onError: showError,
  };
  const remove = useRemoveNodeGrant();
  const removeCallbacks = {
    onSuccess: () => {
      toast.success(t("accessRemoved"));
    },
    onError: showError,
  };
  const updateLinkSharing = useSetLinkSharing();
  const updateLinkSharingCallbacks = {
    onSuccess: () => {
      toast.success(t("linkSharingUpdated"));
    },
    onError: showError,
  };

  function showError(error: unknown) {
    toast.error(
      error instanceof Error ? error.message : t("sharingUpdateFailed")
    );
  }

  const submit = () => {
    if (!selectedUser) {
      toast.error(t("selectUser"));
      return;
    }
    grant.mutate({ nodeId, userId: selectedUser.id, role }, grantCallbacks);
  };

  const grantList = grants.data?.grants ?? [];
  const linkSharingEnabled = linkSharing.data?.enabled ?? false;
  const linkSharingRole = linkSharing.data?.role ?? "viewer";
  const spacePolicy = linkSharing.data?.spacePolicy ?? "editor";
  const effectiveLinkRole =
    linkSharing.data?.effectiveLinkRole !== undefined
      ? linkSharing.data.effectiveLinkRole
      : spacePolicy === "off"
        ? null
        : linkSharingEnabled
          ? spacePolicy === "viewer"
            ? "viewer"
            : linkSharingRole
          : null;
  const effectiveActive = effectiveLinkRole !== null;
  const switchDisabled =
    linkSharing.isPending ||
    updateLinkSharing.isPending ||
    (!linkSharingEnabled && spacePolicy === "off");
  const roleSelectDisabled =
    !linkSharingEnabled ||
    spacePolicy !== "editor" ||
    linkSharing.isPending ||
    updateLinkSharing.isPending;
  const spaceId = nodeDetail.data?.space?.id ?? nodeDetail.data?.node?.spaceId;
  const shareUrl = resourceShareUrl(window.location.origin, nodeId, view);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success(t("linkCopied"));
    } catch {
      toast.error(t("copyLinkFailed"));
    }
  };

  return (
    <Dialog
      open={Boolean(props.node)}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
      title={
        props.node
          ? t("shareNodeTitle", { name: props.node.name })
          : t("shareFallback")
      }
      description={t("shareNodeDescription")}
      width="xl"
    >
      {isTeamSpace ? (
        <p className="m-0 mb-4 text-xs leading-5 text-muted-foreground">
          {t("linkSharingTeamMembersHint")}
        </p>
      ) : (
        <>
          <h3 className="m-0 mb-2 text-sm font-semibold">
            {t("inviteCollaborators")}
          </h3>
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-56 flex-1">
              <SearchSelect<UserSummary>
                items={users.data?.users ?? []}
                value={selectedUser}
                onValueChange={setSelectedUser}
                onInputValueChange={(value, reason) => {
                  if (reason === "item-press") return;
                  setSearch(value);
                }}
                itemToStringLabel={(user) =>
                  `${user.displayName} (@${user.username})`
                }
                itemKey={(user) => user.id}
                placeholder={t("searchUsers")}
                aria-label={t("searchUsers")}
                emptyContent={
                  search.trim().length < 2 ? t("minTwoChars") : undefined
                }
                renderItem={(user) => (
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar size="xs" src={user.avatarUrl} name={user.displayName} />
                    <span className="truncate">{user.displayName}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      @{user.username}
                    </span>
                  </span>
                )}
              />
            </div>
            <Select<ShareRole>
              className="w-32"
              aria-label={t("access")}
              value={role}
              onValueChange={setRole}
              options={[
                { label: t("accessViewer"), value: "viewer" },
                { label: t("accessEditor"), value: "editor" },
              ]}
            />
            <Button onClick={submit} disabled={grant.isPending}>
              {t("inviteAction")}
            </Button>
          </div>

          <Separator className="my-5" />
          <div className="mb-1 flex items-center justify-between gap-3">
            <h3 className="m-0 text-sm font-semibold">
              {t("peopleWithAccess")}
            </h3>
            <span className="text-xs text-subtle-foreground">
              {t("peopleWithAccessCount", { count: grantList.length })}
            </span>
          </div>
          {grantList.length === 0 && !grants.isPending ? (
            <p className="py-4 text-center text-[13px] text-muted-foreground">
              {t("noDirectShares")}
            </p>
          ) : (
            <ul className="grid">
              {grantList.map((item) => (
                <li
                  key={item.user.id}
                  className="flex items-center gap-3 border-b border-border py-3 last:border-0"
                >
                  <Avatar src={item.user.avatarUrl} name={item.user.displayName} />
                  <div className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium">
                      {item.user.displayName}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      @{item.user.username}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <RoleBadge role={item.role} />
                    {item.effectiveRole !== item.role ? (
                      <span className="text-xs text-muted-foreground">
                        {t("effectiveRole", { role: item.effectiveRole })}
                      </span>
                    ) : null}
                    <Tooltip content={t("remove")}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${t("remove")} ${item.user.displayName}`}
                        className="hover:bg-destructive-soft hover:text-destructive"
                        disabled={
                          remove.isPending && remove.variables?.userId === item.user.id
                        }
                        onClick={() => remove.mutate({ nodeId, userId: item.user.id }, removeCallbacks)}
                      >
                        <Trash2 />
                      </Button>
                    </Tooltip>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <Separator className="my-5" />
        </>
      )}
      <h3 className="m-0 mb-2 text-sm font-semibold">
        {t("linkSharing")}
      </h3>
      {isTeamSpace && spacePolicy === "off" ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
          <span>{t("linkSharingSpacePolicyOffBanner")}</span>
          {spaceId ? (
            <a
              className="shrink-0 font-medium text-primary underline"
              href={`/spaces/${encodeURIComponent(spaceId)}/settings`}
            >
              {t("linkSharingGoToSpaceSettings")}
            </a>
          ) : null}
        </div>
      ) : null}
      <div className="shrink-0 overflow-hidden rounded-xl border border-primary/15 bg-primary/5">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Globe2 className="size-5" />
          </span>
          <div className="min-w-48 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">
                {linkSharingEnabled
                  ? t("linkSharingEnabled")
                  : t("linkSharingDisabled")}
              </span>
              <span
                className={
                  effectiveActive
                    ? "size-1.5 rounded-full bg-success"
                    : "size-1.5 rounded-full bg-subtle-foreground"
                }
              />
              {copyCount > 0 ? (
                <span className="text-xs text-muted-foreground">{t("copyCount", { count: copyCount })}</span>
              ) : null}
            </div>
            <p className="m-0 mt-1 text-xs leading-5 text-muted-foreground">
              {linkSharingEnabled
                ? t("linkSharingEnabledDescription")
                : t("linkSharingDisabledDescription")}
            </p>
            {linkSharingEnabled && spacePolicy === "viewer" && linkSharingRole === "editor" ? (
              <p className="m-0 mt-1 text-xs leading-5 text-warning-foreground">
                {t("linkSharingSpacePolicyCapped")}
              </p>
            ) : null}
            {effectiveLinkRole !== null &&
            linkRoleRank(effectiveLinkRole) > linkRoleRank(linkSharingEnabled ? linkSharingRole : null) ? (
              <p className="m-0 mt-1 text-xs leading-5 text-muted-foreground">
                {t("linkSharingInheritedActive", {
                  role: t(effectiveLinkRole === "editor" ? "accessEditor" : "accessViewer"),
                })}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={linkSharingEnabled}
              aria-label={
                linkSharingEnabled
                  ? t("disableLinkSharing")
                  : t("enableLinkSharing")
              }
              disabled={switchDisabled}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-2.5 text-[13px] font-medium text-secondary-foreground shadow-xs transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50"
              onClick={() =>
                updateLinkSharing.mutate({
                  nodeId,
                  enabled: !linkSharingEnabled,
                  role: !linkSharingEnabled && spacePolicy === "viewer" ? "viewer" : linkSharingRole,
                }, updateLinkSharingCallbacks)
              }
            >
              <span
                aria-hidden="true"
                className={
                  linkSharingEnabled
                    ? "relative h-5 w-8 rounded-full bg-primary transition-colors"
                    : "relative h-5 w-8 rounded-full bg-muted-foreground/45 transition-colors"
                }
              >
                <span
                  className={
                    linkSharingEnabled
                      ? "absolute top-0.5 left-0.5 size-4 translate-x-3 rounded-full bg-background shadow-sm transition-transform"
                      : "absolute top-0.5 left-0.5 size-4 translate-x-0 rounded-full bg-background shadow-sm transition-transform"
                  }
                />
              </span>
              {linkSharingEnabled
                ? t("linkSharingOn")
                : t("linkSharingOff")}
            </button>
            <Select<ShareRole>
              className="w-28"
              aria-label={t("linkSharingAccess")}
              value={spacePolicy === "viewer" ? "viewer" : linkSharingRole}
              disabled={roleSelectDisabled}
              onValueChange={(nextRole) =>
                updateLinkSharing.mutate({
                  nodeId,
                  enabled: linkSharingEnabled,
                  role: nextRole,
                }, updateLinkSharingCallbacks)
              }
              options={[
                { label: t("accessViewer"), value: "viewer" },
                { label: t("accessEditor"), value: "editor", disabled: spacePolicy !== "editor" },
              ]}
            />
          </div>
        </div>
        <div className="flex items-center gap-3 border-t border-primary/10 px-3 py-2.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-subtle-foreground">
            {shareUrl}
          </span>
          {props.node?.resource ? (
            <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="size-3.5 accent-primary"
                checked={view === "immersive"}
                onChange={(event) => setView(event.target.checked ? "immersive" : "standard")}
              />
              {t("immersiveView")}
            </label>
          ) : null}
          <Button
            size="sm"
            disabled={!effectiveActive || updateLinkSharing.isPending}
            onClick={() => void copyLink()}
          >
            <Copy />
            {t("copyLink")}
          </Button>
        </div>
      </div>
      {isTeamSpace && isFolderOrContainer ? (
        <p className="mt-2.5 mb-0 text-[11px] leading-4 text-muted-foreground">
          {t("linkSharingTeamFolderPublishingNote")}
        </p>
      ) : null}
      <p className="mt-2.5 mb-0 flex items-center gap-1.5 text-[11px] text-subtle-foreground">
        <LockKeyhole className="size-3.5 shrink-0" />
        {t("linkSharingPrivacyNote")}
      </p>
      {defaultView === "immersive" && <SourceSheets key={nodeId} nodeId={nodeId} linkSharingEnabled={effectiveActive} />}
    </Dialog>
  );
}

function linkRoleRank(role: "editor" | "viewer" | null): number {
  return role === "editor" ? 2 : role === "viewer" ? 1 : 0;
}
