import type { SpaceSettingsPageProps } from "../../page.types";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { useState, type FormEvent } from "react";
import { DeleteSpaceDialog, spaceQueryOptions, useUpdateSpace } from "../../../features/spaces";
import type { components } from "../../../../../generated/http/schema";
import { useI18n } from "../../../shared/i18n";
import { Button, Field, Input, Select, Textarea, toast } from "../../../shared/ui";

type SpaceLinkSharing = components["schemas"]["SpaceLinkSharing"];

export function WikiSpaceSettingsPage({ spaceId }: SpaceSettingsPageProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-background">
      <div className="mx-auto max-w-6xl px-6 py-6 max-[720px]:px-4 max-[720px]:py-4">
        <SpaceGeneralSettings key={spaceId} spaceId={spaceId} />
      </div>
    </div>
  );
}

function SpaceGeneralSettings({ spaceId }: { readonly spaceId: string }) {
  const navigate = useNavigate();
  const spaces = useQuery(spaceQueryOptions(spaceId));
  const { t } = useI18n();
  const space = spaces.data;
  const [name, setName] = useState(space?.name ?? "");
  const [publicRead, setPublicRead] = useState(space?.publicRead ?? false);
  const [linkSharing, setLinkSharing] = useState<SpaceLinkSharing>(space?.linkSharing ?? "off");
  const [linkSharingChanged, setLinkSharingChanged] = useState(false);
  const [description, setDescription] = useState(space?.description ?? "");
  const [error, setError] = useState<string>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const rename = useUpdateSpace(spaceId);
  function update(values: Parameters<typeof rename.mutate>[0]) {
    rename.mutate(values, {
      onSuccess: () => {
        toast.success(t("spaceRenamed"));
        void navigate({ to: "/spaces/$spaceId", params: { spaceId } });
      },
      onError: (mutationError) => toast.error(mutationError.message),
    });
  }
  if (!space) return null;
  const canEdit = space.capabilities.renameSpace;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError(t("enterSpaceName"));
      return;
    }
    update({
      name: name.trim(),
      publicRead,
      description: description.trim(),
      ...(space.type === "team" && linkSharingChanged ? { linkSharing } : {}),
    });
  };
  const copySpaceId = async () => {
    try {
      await navigator.clipboard.writeText(spaceId);
      toast.success(t("spaceIdCopied"));
    } catch {
      toast.error(t("copySpaceIdFailed"));
    }
  };

  const canDelete = space.type === "team" && space.capabilities.deleteSpace;

  return (
    <div className="grid max-w-xl gap-8">
      <form className="grid gap-6" onSubmit={submit}>
        <Field label={t("spaceName")} htmlFor="space-name" error={error}>
          <Input
            id="space-name"
            maxLength={100}
            value={name}
            disabled={!canEdit}
            invalid={Boolean(error)}
            onChange={(event) => {
              setError(undefined);
              setName(event.target.value);
            }}
          />
          {space.type === "team" ? (
            <div className="flex min-w-0 items-center gap-1 text-xs text-subtle-foreground">
              <span className="shrink-0">{t("teamSpaceId")}:</span>
              <code className="truncate text-foreground" title={spaceId}>
                {spaceId}
              </code>
              <Button
                type="button"
                aria-label={t("copySpaceId")}
                title={t("copySpaceId")}
                size="icon-sm"
                variant="ghost"
                onClick={() => void copySpaceId()}
              >
                <Copy />
              </Button>
            </div>
          ) : null}
        </Field>
        <Field label={t("spaceDescription")} htmlFor="space-description" hint={t("spaceDescriptionHint")}>
          <Textarea
            id="space-description"
            maxLength={350}
            rows={3}
            value={description}
            disabled={!canEdit}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-border p-4">
          <span className="grid gap-1">
            <span className="text-sm font-medium text-foreground">{t("publicRead")}</span>
            <span className="text-sm text-subtle-foreground">{t("publicReadDescription")}</span>
          </span>
          <input
            className="mt-0.5 size-4 accent-primary"
            type="checkbox"
            checked={publicRead}
            disabled={!canEdit}
            onChange={(event) => setPublicRead(event.target.checked)}
          />
        </label>
        {space.type === "team" ? (
          <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-border p-4">
            <span className="grid min-w-52 flex-1 gap-1">
              <span className="text-sm font-medium text-foreground">{t("linkSharingSpacePolicy")}</span>
              <span className="text-sm text-subtle-foreground">{t("linkSharingSpacePolicyDescription")}</span>
            </span>
            <Select<SpaceLinkSharing>
              className="w-56 shrink-0"
              aria-label={t("linkSharingSpacePolicy")}
              value={linkSharingChanged ? linkSharing : (space.linkSharing ?? "off")}
              disabled={!canEdit}
              onValueChange={(next) => {
                setLinkSharing(next);
                setLinkSharingChanged(true);
              }}
              options={[
                { label: t("linkSharingPolicyOffOption"), value: "off" },
                { label: t("linkSharingPolicyViewerOption"), value: "viewer" },
                { label: t("linkSharingPolicyEditorOption"), value: "editor" },
              ]}
            />
          </div>
        ) : null}
        <div className="flex justify-end">
          <Button type="submit" disabled={!canEdit || rename.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
      {canDelete ? (
        <section className="grid gap-3" aria-labelledby="wiki-settings-danger-heading">
          <h3 id="wiki-settings-danger-heading" className="text-base font-semibold text-destructive">
            {t("settingsDangerZone")}
          </h3>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-destructive/30 p-4">
            <div className="min-w-0 flex-1 basis-56">
              <h4 className="text-sm font-medium text-foreground">{t("deleteSpace")}</h4>
              <p className="mt-1 text-sm text-subtle-foreground">{t("deleteSpaceDescription")}</p>
            </div>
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
      ) : null}
    </div>
  );
}
