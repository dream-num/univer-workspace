import { useState, type FormEvent } from "react";
import type { components } from "../../../../generated/http/schema.js";
import { useUpdateNode } from "./nodes.commands";
import { useI18n } from "../../shared/i18n";
import { Button, Dialog, DialogClose, Field, Input, toast } from "../../shared/ui";

type Node = components["schemas"]["NodePage"]["nodes"][number];

/**
 * Pure rename dialog for list rows. Moving items is handled separately by
 * `MoveNodeDialog` so renaming a file never overwrites its parent folder.
 */
export function useNodeEditDialog() {
  const [editNode, setEditNode] = useState<Node | null>(null);
  const [editName, setEditName] = useState("");
  const { t } = useI18n();
  const updateNode = useUpdateNode();

  const submitEdit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed) return;
    if (!editNode) {
      toast.error("No node is selected.");
      return;
    }
    updateNode.mutate(
      {
        nodeId: editNode.id,
        body: { name: trimmed },
      },
      {
        onSuccess: () => {
          setEditNode(null);
          toast.success(t("itemUpdated"));
        },
        onError: (error) => toast.error(error instanceof Error ? error.message : t("updateFailed")),
      },
    );
  };

  return {
    onEdit: (node: Node) => {
      setEditName(node.name);
      setEditNode(node);
    },
    dialog: (
      <NodeEditDialog
        editNode={editNode}
        setEditNode={setEditNode}
        editName={editName}
        setEditName={setEditName}
        submitEdit={submitEdit}
        pending={updateNode.isPending}
      />
    ),
  };
}

export function NodeEditDialog({
  editNode,
  setEditNode,
  editName,
  setEditName,
  submitEdit,
  pending,
}: {
  readonly editNode: Node | null;
  readonly setEditNode: (node: Node | null) => void;
  readonly editName: string;
  readonly setEditName: (name: string) => void;
  readonly submitEdit: (event: FormEvent) => void;
  readonly pending: boolean;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      open={Boolean(editNode)}
      onOpenChange={(next) => {
        if (!next) setEditNode(null);
      }}
      title={editNode ? t("editNodeTitle", { name: editNode.name }) : t("editNodeFallback")}
      footer={
        <>
          <DialogClose render={<Button variant="secondary">{t("cancel")}</Button>} />
          <Button onClick={submitEdit} disabled={pending || !editName.trim()}>
            {t("save")}
          </Button>
        </>
      }
    >
      <form onSubmit={submitEdit} className="grid gap-4">
        <Field label={t("name")} htmlFor="edit-node-name" required>
          <Input
            id="edit-node-name"
            autoFocus
            maxLength={255}
            value={editName}
            onChange={(event) => setEditName(event.target.value)}
            onFocus={(event) => {
              const value = event.currentTarget.value;
              const dotIndex = value.lastIndexOf(".");
              event.currentTarget.setSelectionRange(0, dotIndex > 0 ? dotIndex : value.length);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}
