import { useState, type FormEvent } from "react";
import { useI18n } from "../../shared/i18n";
import { Button, Dialog, DialogClose, Field, Input, toast } from "../../shared/ui";
import { useDeleteSpace } from "./spaces.commands";

export function DeleteSpaceDialog({
  spaceId,
  spaceName,
  open,
  onOpenChange,
  onDeleted,
}: {
  readonly spaceId: string;
  readonly spaceName: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDeleted: () => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [confirmation, setConfirmation] = useState("");
  const deleteSpace = useDeleteSpace(spaceId);
  const confirmed = confirmation.trim() === spaceName.trim() && spaceName.trim().length > 0;

  const handleOpenChange = (next: boolean) => {
    if (!next) setConfirmation("");
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!confirmed || deleteSpace.isPending) return;
    deleteSpace.mutate(undefined, {
      onSuccess: async () => {
        setConfirmation("");
        onOpenChange(false);
        toast.success(t("spaceDeleted"));
        await onDeleted();
      },
      onError: (mutationError) => {
        toast.error(
          mutationError instanceof Error ? mutationError.message : t("spaceDeleteFailed"),
        );
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t("deleteSpaceTitle", { name: spaceName })}
      description={t("deleteSpaceWarning")}
      footer={
        <>
          <DialogClose render={<Button variant="secondary" disabled={deleteSpace.isPending}>{t("cancel")}</Button>} />
          <Button
            type="submit"
            form="delete-space-form"
            variant="destructive"
            disabled={!confirmed || deleteSpace.isPending}
          >
            {deleteSpace.isPending ? "…" : t("deleteSpaceConfirmAction")}
          </Button>
        </>
      }
    >
      <form id="delete-space-form" onSubmit={submit}>
        <Field
          label={t("deleteSpaceConfirmLabel", { name: spaceName })}
          htmlFor="delete-space-confirmation"
        >
          <Input
            id="delete-space-confirmation"
            autoFocus
            autoComplete="off"
            value={confirmation}
            placeholder={spaceName}
            disabled={deleteSpace.isPending}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}
