import type { SpaceSettingsPageProps } from "../../page.types";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Check, Copy, Globe, Link2, LockKeyhole } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { DeleteSpaceDialog, spaceQueryOptions, useUpdateSpace } from "../../../features/spaces";
import { useI18n } from "../../../shared/i18n";
import { Button, ConfirmDialog, Input, Switch, Textarea, toast } from "../../../shared/ui";
import { SpaceVisibilityBadge } from "../space-visibility-badge";
import { WikiSpaceSettingsLayout } from "../wiki-space-settings-layout";

export function WikiSpaceSettingsPage({ spaceId, section }: SpaceSettingsPageProps) {
  const current = section === "more" ? "more" : "general";
  return (
    <WikiSpaceSettingsLayout spaceId={spaceId} current={current}>
      {current === "more" ? (
        <SpaceMoreSettings key={spaceId} spaceId={spaceId} />
      ) : (
        <SpaceGeneralSettings key={spaceId} spaceId={spaceId} />
      )}
    </WikiSpaceSettingsLayout>
  );
}

function SpaceGeneralSettings({ spaceId }: { readonly spaceId: string }) {
  const spaces = useQuery(spaceQueryOptions(spaceId));
  const { t } = useI18n();
  const space = spaces.data;

  const [name, setName] = useState(space?.name ?? "");
  const [description, setDescription] = useState(space?.description ?? "");
  const [nameError, setNameError] = useState<string>();
  const [copiedField, setCopiedField] = useState<"id" | "link" | null>(null);
  const [confirmPrivateOpen, setConfirmPrivateOpen] = useState(false);
  const [confirmPersonalPublicOpen, setConfirmPersonalPublicOpen] = useState(false);

  const updateSpace = useUpdateSpace(spaceId);

  useEffect(() => {
    if (!space) return;
    setName(space.name);
    setDescription(space.description);
  }, [space?.name, space?.description]);

  if (!space) return null;

  const canEdit = space.capabilities.renameSpace;
  const canRename = canEdit && space.type === "team";
  const trimmedName = name.trim();
  const trimmedDescription = description.trim();
  const isNameDirty = canRename && trimmedName !== space.name;
  const isDescriptionDirty = trimmedDescription !== space.description;
  const isProfileDirty = isNameDirty || isDescriptionDirty;
  const spaceUrl = new URL(`/spaces/${encodeURIComponent(spaceId)}`, window.location.origin).toString();

  function mutateSpace(
    values: Parameters<typeof updateSpace.mutate>[0],
    options?: { readonly onSuccess?: () => void },
  ) {
    updateSpace.mutate(values, {
      onSuccess: () => {
        toast.success(t("spaceSettingsSaved"));
        options?.onSuccess?.();
      },
      onError: (mutationError) => {
        toast.error(mutationError.message);
      },
    });
  }

  const submitProfile = (event: FormEvent) => {
    event.preventDefault();
    if (canRename && !trimmedName) {
      setNameError(t("enterSpaceName"));
      return;
    }
    mutateSpace({
      ...(isNameDirty ? { name: trimmedName } : {}),
      ...(isDescriptionDirty ? { description: trimmedDescription } : {}),
    });
  };

  const resetProfile = () => {
    setName(space.name);
    setDescription(space.description);
    setNameError(undefined);
  };

  const copyValue = async (field: "id" | "link", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      toast.success(t(field === "link" ? "linkCopied" : "spaceIdCopied"));
      window.setTimeout(() => {
        setCopiedField((current) => (current === field ? null : current));
      }, 1800);
    } catch {
      toast.error(t(field === "link" ? "copyLinkFailed" : "copySpaceIdFailed"));
    }
  };

  const handlePublicReadChange = (next: boolean) => {
    if (!next && space.publicRead) {
      setConfirmPrivateOpen(true);
      return;
    }
    if (next && !space.publicRead && space.type === "personal") {
      setConfirmPersonalPublicOpen(true);
      return;
    }
    mutateSpace({ publicRead: next });
  };

  return (
    <div className="grid gap-8 pb-12" aria-busy={updateSpace.isPending}>
      {!canEdit ? (
        <p role="status" className="m-0 rounded-lg border border-border bg-surface/50 px-4 py-3 text-sm text-muted-foreground">
          {t("settingsReadOnly")}
        </p>
      ) : null}

      {/* Section 1: Basic Information (light, stacked form directly on canvas) */}
      <form className="grid max-w-xl gap-5" onSubmit={submitProfile}>
        {space.type === "team" ? (
          <div className="grid gap-1.5">
            <label htmlFor="wiki-space-name" className="text-[13.5px] font-medium text-foreground">
              {t("spaceName")}
            </label>
            <Input
              id="wiki-space-name"
              maxLength={100}
              value={name}
              disabled={!canEdit || updateSpace.isPending}
              invalid={Boolean(nameError)}
              onChange={(event) => {
                setNameError(undefined);
                setName(event.target.value);
              }}
            />
            {nameError ? (
              <p role="alert" className="m-0 text-xs text-destructive">
                {nameError}
              </p>
            ) : null}
            <div className="flex min-w-0 items-center gap-1 text-xs text-subtle-foreground">
              <span className="shrink-0">{t("teamSpaceId")}:</span>
              <code className="truncate font-mono text-muted-foreground" title={spaceId}>
                {spaceId}
              </code>
              <button
                type="button"
                aria-label={t("copySpaceId")}
                title={t("copySpaceId")}
                onClick={() => void copyValue("id", spaceId)}
                className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-subtle-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {copiedField === "id" ? (
                  <Check className="size-3 text-success" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            </div>
          </div>
        ) : null}

        <div className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="wiki-space-description" className="text-[13.5px] font-medium text-foreground">
              {t("spaceDescription")}
            </label>
            <span className="text-[11px] text-subtle-foreground tnum">
              {description.length} / 350
            </span>
          </div>
          <Textarea
            id="wiki-space-description"
            maxLength={350}
            rows={3}
            placeholder={t("spaceDescriptionHint")}
            value={description}
            disabled={!canEdit || updateSpace.isPending}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="submit"
              size="sm"
              disabled={!isProfileDirty || (canRename && !trimmedName) || updateSpace.isPending}
            >
              {t("saveChanges")}
            </Button>
            {isProfileDirty ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={updateSpace.isPending}
                  onClick={resetProfile}
                >
                  {t("cancel")}
                </Button>
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="size-1.5 rounded-full bg-brand-600" aria-hidden="true" />
                  {t("unsavedChanges")}
                </span>
              </>
            ) : null}
          </div>
        ) : null}
      </form>

      {/* Section 2: Access & Visibility */}
      <section className="grid max-w-xl gap-3 border-t border-border pt-7">
        <div>
          <h2 className="m-0 text-sm font-semibold text-foreground">{t("spaceSettingsAccess")}</h2>
          <p className="m-0 mt-0.5 text-xs text-muted-foreground">{t("spaceSettingsAccessDescription")}</p>
        </div>

        <div className="overflow-hidden rounded-lg border border-border bg-background divide-y divide-border">
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
                {space.publicRead ? <Globe className="size-4" /> : <LockKeyhole className="size-4" />}
              </span>
              <div className="grid min-w-0 gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span id="wiki-public-read-label" className="text-[13.5px] font-medium text-foreground">
                    {t("publicRead")}
                  </span>
                  <SpaceVisibilityBadge publicRead={space.publicRead} showIcon={false} />
                </div>
                <p id="wiki-public-read-desc" className="m-0 text-xs leading-5 text-muted-foreground">
                  {t("publicReadDescription")}
                </p>
              </div>
            </div>
            <Switch
              checked={space.publicRead}
              disabled={!canEdit || updateSpace.isPending}
              aria-labelledby="wiki-public-read-label"
              aria-describedby="wiki-public-read-desc"
              onCheckedChange={handlePublicReadChange}
            />
          </div>

          {space.publicRead ? (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-surface/40 px-4 py-2.5">
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
                <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
                <code className="truncate font-mono text-[11px] text-foreground">{spaceUrl}</code>
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void copyValue("link", spaceUrl)}
              >
                {copiedField === "link" ? <Check className="text-success" /> : <Copy />}
                {t("copySpaceLink")}
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      <ConfirmDialog
        open={confirmPersonalPublicOpen}
        onOpenChange={setConfirmPersonalPublicOpen}
        title={t("spaceSettingsPublicPersonalOnTitle")}
        description={t("spaceSettingsPublicPersonalOnDescription")}
        confirmText={t("turnOn")}
        cancelText={t("cancel")}
        danger
        disabled={updateSpace.isPending}
        onConfirm={() => {
          mutateSpace({ publicRead: true }, { onSuccess: () => setConfirmPersonalPublicOpen(false) });
        }}
      />

      <ConfirmDialog
        open={confirmPrivateOpen}
        onOpenChange={setConfirmPrivateOpen}
        title={t("spaceSettingsPublicOffTitle")}
        description={t("spaceSettingsPublicOffDescription")}
        confirmText={t("turnOff")}
        cancelText={t("cancel")}
        danger
        disabled={updateSpace.isPending}
        onConfirm={() => {
          mutateSpace({ publicRead: false }, { onSuccess: () => setConfirmPrivateOpen(false) });
        }}
      />
    </div>
  );
}

function SpaceMoreSettings({ spaceId }: { readonly spaceId: string }) {
  const navigate = useNavigate();
  const spaces = useQuery(spaceQueryOptions(spaceId));
  const { t } = useI18n();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const space = spaces.data;

  if (!space) return null;

  const canDelete = space.type === "team" && space.capabilities.deleteSpace;

  if (!canDelete) {
    return (
      <p role="status" className="m-0 max-w-xl rounded-lg border border-border bg-surface/50 px-4 py-3 text-sm text-muted-foreground">
        {t("settingsReadOnly")}
      </p>
    );
  }

  return (
    <section
      className="grid max-w-xl gap-4 pb-12"
      aria-labelledby="wiki-settings-more-heading"
    >
      <h2 id="wiki-settings-more-heading" className="m-0 text-sm font-semibold text-foreground">
        {t("spaceManagement")}
      </h2>

      <div className="flex items-start gap-2.5 rounded-lg bg-warning-soft px-3.5 py-3 text-[13px] leading-5 text-warning-soft-foreground">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <p className="m-0">{t("deleteSpaceDescription")}</p>
      </div>

      <div>
        <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
          {t("deleteSpace")}
        </Button>
      </div>

      <DeleteSpaceDialog
        spaceId={spaceId}
        spaceName={space.name}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={async () => {
          await navigate({ to: "/home", replace: true });
        }}
      />
    </section>
  );
}
