import { lazy, Suspense, useEffect } from "react";
import type { components } from "../../../../generated/http/schema.js";
import { useI18n } from "../../shared/i18n";
import { isMobileDevice } from "../../shared/platform";
import { Spinner } from "../../shared/ui";
import type { CollaborationEditorProps } from "./collaboration-editor";
import { preloadEditorAssets } from "./editor-assets";

const mobile = isMobileDevice();
const SheetEditor = mobile
  ? lazy(() => import("./units/sheet/sheet-editor.mobile"))
  : lazy(() => import("./units/sheet/sheet-editor"));
const DocEditor = mobile
  ? lazy(() => import("./units/doc/doc-editor.mobile"))
  : lazy(() => import("./units/doc/doc-editor"));
const SlideEditor = mobile
  ? lazy(() => import("./units/slide/slide-editor.mobile"))
  : lazy(() => import("./units/slide/slide-editor"));
const BoardEditor = mobile
  ? lazy(() => import("./units/board/board-editor.mobile"))
  : lazy(() => import("./units/board/board-editor"));
const BaseEditor = mobile
  ? lazy(() => import("./units/base/base-editor.mobile"))
  : lazy(() => import("./units/base/base-editor"));
const PdfEditor = mobile
  ? lazy(() => import("./units/pdf/pdf-editor.mobile"))
  : lazy(() => import("./units/pdf/pdf-editor"));

type UnitType = components["schemas"]["UnitType"];

export function ResourceEditor(props: {
  readonly previewToken?: string;
  readonly unitId: string;
  readonly unitType: NonNullable<UnitType>;
  readonly user: CollaborationEditorProps["user"];
  readonly collaborationScope?: CollaborationEditorProps["collaborationScope"];
  readonly mappedUnitIds?: CollaborationEditorProps["mappedUnitIds"];
  readonly readOnly?: boolean;
  readonly editableDocEmbeds?: boolean;
  readonly onCollaboratorsChange?: CollaborationEditorProps["onCollaboratorsChange"];
}) {
  const { language } = useI18n();
  const isTrunk = (props.collaborationScope?.kind ?? "trunk") === "trunk";
  const hasHistory = props.unitType !== "pdf";
  const needsEmbedUI = !mobile && props.unitType !== "pdf";
  const needsEditHistoryLocale = isTrunk && hasHistory;
  const needsDocHistoryLocale = isTrunk && props.unitType === "doc";

  useEffect(() => {
    preloadEditorAssets({
      language,
      embedUI: needsEmbedUI,
      editHistoryLocale: needsEditHistoryLocale,
      docHistoryLocale: needsDocHistoryLocale,
    });
  }, [language, needsEmbedUI, needsEditHistoryLocale, needsDocHistoryLocale]);

  const editorProps = {
    unitId: props.unitId,
    ...(props.previewToken ? { previewToken: props.previewToken } : {}),
    user: props.user,
    ...(props.onCollaboratorsChange
      ? { onCollaboratorsChange: props.onCollaboratorsChange }
      : {}),
    ...(props.readOnly === undefined
      ? {}
      : { readOnly: props.readOnly }),
    ...(props.collaborationScope
      ? { collaborationScope: props.collaborationScope }
      : {}),
    ...(props.mappedUnitIds
      ? { mappedUnitIds: props.mappedUnitIds }
      : {}),
  };
  return (
    <Suspense
      fallback={
        <div className="grid h-full place-items-center">
          <Spinner className="size-6 text-brand-600" />
        </div>
      }
    >
      {props.unitType === "sheet" ? (
        <SheetEditor {...editorProps} />
      ) : props.unitType === "doc" ? (
        <DocEditor {...editorProps} editableDocEmbeds={props.editableDocEmbeds === true && !mobile} />
      ) : props.unitType === "slide" ? (
        <SlideEditor {...editorProps} />
      ) : props.unitType === "board" ? (
        <BoardEditor {...editorProps} />
      ) : props.unitType === "pdf" ? (
        <PdfEditor {...editorProps} />
      ) : <BaseEditor {...editorProps} />}
    </Suspense>
  );
}
