import { Search, Trash2, UserPlus, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSetMemberRole, useRemoveMember } from "./permissions.commands";
import { useI18n } from "../../shared/i18n";
import { cn } from "../../shared/utils/cn";
import {
  Avatar,
  Button,
  ConfirmDialog,
  Dialog,
  Empty,
  Input,
  SearchSelect,
  Select,
  toast,
} from "../../shared/ui";
import { teamMembersQueryOptions, userSearchQueryOptions } from "./permissions.queries";
import { RoleBadge } from "./role-badge";

type TeamRole = "admin" | "editor" | "viewer";
type MemberRole = "owner" | TeamRole;
type RoleFilter = "all" | TeamRole;
type UserSummary = {
  readonly id: string;
  readonly displayName: string;
  readonly username: string;
  readonly avatarUrl?: string | null;
};

function matchesRoleFilter(role: MemberRole, filter: RoleFilter): boolean {
  if (filter === "all") return true;
  if (filter === "admin") return role === "owner" || role === "admin";
  return role === filter;
}

export function TeamMemberManager(props: {
  readonly presentation: "standard" | "compact";
  readonly spaceId: string;
  readonly spaceName: string;
  readonly canManage: boolean;
  readonly actorRole: MemberRole;
  readonly searchQuery?: string;
  readonly onSearchChange?: (value: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [selectedUser, setSelectedUser] = useState<UserSummary | null>(null);
  const [role, setRole] = useState<TeamRole>("viewer");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [adding, setAdding] = useState(false);
  const { t } = useI18n();
  const compact = props.presentation === "compact";
  const members = useQuery(teamMembersQueryOptions(props.spaceId));
  const users = useQuery(userSearchQueryOptions(search));

  const update = useSetMemberRole();
  const updateCallbacks = {
    onSuccess: () => {
      setSelectedUser(null);
      setSearch("");
      setAdding(false);
      toast.success(t("membershipUpdated"));
    },
    onError: showError,
  };
  const remove = useRemoveMember();
  const removeCallbacks = {
    onSuccess: () => {
      toast.success(t("memberRemoved"));
    },
    onError: showError,
  };
  const changeRole = useSetMemberRole();
  const changeRoleCallbacks = {
    onSuccess: () => {
      toast.success(t("roleUpdated"));
    },
    onError: showError,
  };

  function showError(error: unknown) {
    toast.error(error instanceof Error ? error.message : t("membershipUpdateFailed"));
  }

  const roleOptions: ReadonlyArray<{
    readonly label: string;
    readonly value: TeamRole;
  }> = (
    [
      { label: t("accessAdmin"), value: "admin" },
      { label: t("accessEditor"), value: "editor" },
      { label: t("accessViewer"), value: "viewer" },
    ] as const
  ).filter((option) => props.actorRole === "owner" || option.value !== "admin");

  const existing = new Set((members.data?.members ?? []).map((member) => member.user.id));
  const allMembers: readonly { readonly user: UserSummary; readonly role: MemberRole }[] = members.data
    ? [
        {
          user: members.data.owner,
          role: "owner" as const,
        },
        ...members.data.members,
      ]
    : [];
  const normalizedSearch = (props.searchQuery ?? "").trim().toLocaleLowerCase();
  const activeRoleFilter = compact ? "all" : roleFilter;
  const visibleMembers = allMembers.filter((member) => {
    if (!matchesRoleFilter(member.role, activeRoleFilter)) return false;
    if (!normalizedSearch) return true;
    return [member.user.displayName, member.user.username, member.role].some((value) =>
      value.toLocaleLowerCase().includes(normalizedSearch),
    );
  });

  const roleFilterOptions: readonly {
    readonly value: RoleFilter;
    readonly label: string;
    readonly count: number;
  }[] = [
    { value: "all", label: t("all"), count: allMembers.length },
    {
      value: "admin",
      label: t("accessAdmin"),
      count: allMembers.filter((m) => m.role === "owner" || m.role === "admin").length,
    },
    {
      value: "editor",
      label: t("accessEditor"),
      count: allMembers.filter((m) => m.role === "editor").length,
    },
    {
      value: "viewer",
      label: t("accessViewer"),
      count: allMembers.filter((m) => m.role === "viewer").length,
    },
  ];

  const openAddDialog = () => {
    const defaultRole =
      !compact && roleFilter !== "all" && roleOptions.some((o) => o.value === roleFilter)
        ? roleFilter
        : "viewer";
    setRole(defaultRole);
    setAdding(true);
  };

  const handleAddDialogChange = (open: boolean) => {
    setAdding(open);
    if (!open) {
      setSelectedUser(null);
      setSearch("");
    }
  };

  const submit = () => {
    if (!selectedUser) {
      toast.error(t("selectUser"));
      return;
    }
    update.mutate({ spaceId: props.spaceId, userId: selectedUser.id, role }, updateCallbacks);
  };

  const addMemberDialog = props.canManage ? (
    <Dialog
      open={adding}
      onOpenChange={handleAddDialogChange}
      title={t("addMember")}
      description={t("spaceMembersDescription")}
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 basis-56 flex-1">
          <SearchSelect<UserSummary>
            items={(users.data?.users ?? []).filter((user) => !existing.has(user.id))}
            value={selectedUser}
            onValueChange={setSelectedUser}
            onInputValueChange={(value, reason) => {
              if (reason === "item-press") return;
              setSearch(value);
            }}
            itemToStringLabel={(user) => `${user.displayName} (@${user.username})`}
            itemKey={(user) => user.id}
            placeholder={t("searchUsers")}
            aria-label={t("searchUsers")}
            renderItem={(user) => (
              <span className="flex min-w-0 items-center gap-2">
                <Avatar size="xs" src={user.avatarUrl} name={user.displayName} />
                <span className="truncate">{user.displayName}</span>
                <span className="truncate text-xs text-muted-foreground">@{user.username}</span>
              </span>
            )}
          />
        </div>
        <Select<TeamRole>
          className="w-32"
          aria-label={t("access")}
          value={role}
          onValueChange={setRole}
          options={roleOptions}
        />
        <Button onClick={submit} disabled={update.isPending}>
          <UserPlus />
          {t("addMember")}
        </Button>
      </div>
    </Dialog>
  ) : null;

  const memberRows = visibleMembers.map((item) => {
    const locked =
      item.role === "owner" ||
      !props.canManage ||
      (props.actorRole === "admin" && item.role === "admin");
    return (
      <MemberListItem
        key={item.user.id}
        user={item.user}
        role={item.role}
        locked={locked}
        compact={compact}
        roleOptions={roleOptions}
        rolePending={changeRole.isPending && changeRole.variables?.userId === item.user.id}
        removePending={remove.isPending && remove.variables?.userId === item.user.id}
        onChangeRole={(nextRole) =>
          changeRole.mutate(
            { spaceId: props.spaceId, userId: item.user.id, role: nextRole },
            changeRoleCallbacks,
          )
        }
        onRemove={() =>
          remove.mutate({ spaceId: props.spaceId, userId: item.user.id }, removeCallbacks)
        }
      />
    );
  });

  if (!compact) {
    return (
      <div className="grid">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t("access")}>
            {roleFilterOptions.map((option) => {
              const active = roleFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRoleFilter(option.value)}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                    active
                      ? "bg-brand-50 font-medium text-brand-700"
                      : "text-muted-foreground hover:bg-surface hover:text-foreground",
                  )}
                >
                  <span>{option.label}</span>
                  <span
                    className={cn(
                      "text-[11px] tnum",
                      active ? "text-brand-700/80" : "text-subtle-foreground",
                    )}
                  >
                    {option.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 max-[720px]:w-full">
            {props.onSearchChange ? (
              <div className="relative w-52 max-[720px]:min-w-0 max-[720px]:flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle-foreground"
                  aria-hidden="true"
                />
                <Input
                  aria-label={t("searchMembers")}
                  placeholder={t("searchMembers")}
                  className="h-8 pr-7 pl-8 text-xs"
                  value={props.searchQuery ?? ""}
                  onChange={(event) => props.onSearchChange?.(event.target.value)}
                />
                {props.searchQuery ? (
                  <button
                    type="button"
                    aria-label={t("clearSearch")}
                    className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded text-subtle-foreground hover:bg-accent hover:text-foreground"
                    onClick={() => props.onSearchChange?.("")}
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ) : null}

            {props.canManage ? (
              <Button size="sm" onClick={openAddDialog}>
                <UserPlus />
                {t("addMember")}
              </Button>
            ) : null}
          </div>
        </div>

        {visibleMembers.length === 0 ? (
          <Empty className="py-12" title={t("settingsNoCollaborators")} />
        ) : (
          <ul className="m-0 grid divide-y divide-border border-b border-border p-0">
            {memberRows}
          </ul>
        )}

        {addMemberDialog}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col rounded-[6px] border border-border">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-t-[6px] border-b border-border bg-surface p-4">
        <div>
          <h3 className="mb-1 text-sm font-semibold">{t("settingsManageAccess")}</h3>
          <p className="m-0 text-[13px] text-muted-foreground">{t("spaceMembersDescription")}</p>
        </div>
        {props.canManage ? (
          <Button size="sm" className="rounded-[6px]" onClick={openAddDialog}>
            <UserPlus />
            {t("addMember")}
          </Button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 px-4">
        {visibleMembers.length === 0 ? (
          <Empty className="py-8" title={t("settingsNoCollaborators")} />
        ) : (
          <ul className="m-0 grid p-0">{memberRows}</ul>
        )}
      </div>

      {addMemberDialog}
    </div>
  );
}

function MemberListItem({
  user,
  role,
  locked,
  compact,
  roleOptions,
  rolePending,
  removePending,
  onChangeRole,
  onRemove,
}: {
  readonly user: UserSummary;
  readonly role: MemberRole;
  readonly locked: boolean;
  readonly compact: boolean;
  readonly roleOptions: ReadonlyArray<{ readonly label: string; readonly value: TeamRole }>;
  readonly rolePending: boolean;
  readonly removePending: boolean;
  readonly onChangeRole: (nextRole: TeamRole) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useI18n();
  return (
    <li
      className={cn(
        "flex items-center gap-3",
        compact ? "border-b border-border py-3 last:border-0" : "py-3.5",
      )}
    >
      <Avatar src={user.avatarUrl} name={user.displayName} />
      <div className="grid min-w-0 flex-1">
        <span className="truncate text-sm font-medium text-foreground">{user.displayName}</span>
        <span className="truncate text-xs text-muted-foreground">@{user.username}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {locked || role === "owner" ? (
          <RoleBadge role={role} />
        ) : (
          <>
            <Select<TeamRole>
              size="sm"
              className="w-28"
              aria-label={t("access")}
              value={role}
              disabled={rolePending}
              options={roleOptions}
              onValueChange={onChangeRole}
            />
            <ConfirmDialog
              title={t("removeMemberConfirmTitle", { name: user.displayName })}
              description={t("removeMemberConfirmDescription")}
              confirmText={t("remove")}
              cancelText={t("cancel")}
              danger
              disabled={removePending}
              onConfirm={onRemove}
              trigger={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${t("remove")} ${user.displayName}`}
                  title={t("remove")}
                  className="hover:bg-destructive-soft hover:text-destructive"
                  disabled={removePending}
                >
                  <Trash2 />
                </Button>
              }
            />
          </>
        )}
      </div>
    </li>
  );
}
