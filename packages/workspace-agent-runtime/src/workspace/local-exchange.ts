/**
 * Office <-> Workspace HTTP exchange helpers.
 *
 * Office files are uploaded directly to Workspace Server's synchronous
 * Worktree or Trunk exchange routes, and exports download raw Office bytes
 * directly from the server. No client-side exchange-node conversion or
 * client-chosen unitId is involved, so imported Units always own their
 * authoritative server-generated unitId and embedded Worktree/Trunk Assets.
 *
 * @module dsh-univer-workspace-plugin/provider/local-exchange
 */

import { basename, extname } from "node:path";
import type { WorkspaceHttpClient } from "./workspace-client.js";
import { WorkspaceApiError, readJson } from "./api-errors.js";
import { newIdempotencyKey, openResource, type CreatedDocument } from "./resources-api.js";
import { narrowWorktreeUnit, type WorktreeUnitDescriptor } from "./worktree-api.js";

export type LocalExchangeUnitType = "sheet" | "doc" | "slide" | "base";
export type LocalExchangeFormat = "xlsx" | "csv" | "tsv" | "docx" | "pptx";

export class LocalExchangeError extends Error {
  constructor(
    message: string,
    readonly code:
      | "UNSUPPORTED_IMPORT_FORMAT"
      | "UNSUPPORTED_EXPORT_FORMAT"
      | "EXPORT_TYPE_MISMATCH"
      | "INVALID_UNIT_DATA",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "LocalExchangeError";
  }
}

/** Infer the Unit type from an Office filename, checking an explicit type. */
export function inferImportUnitType(
  fileName: string,
  explicit?: LocalExchangeUnitType,
): LocalExchangeUnitType {
  const extension = extname(fileName).toLowerCase();
  const inferred: LocalExchangeUnitType | undefined =
    extension === ".xls" ||
    extension === ".xlsx" ||
    extension === ".xlsm" ||
    extension === ".csv" ||
    extension === ".tsv"
      ? "sheet"
      : extension === ".doc" || extension === ".docx"
        ? "doc"
        : extension === ".ppt" ||
            extension === ".pptx" ||
            extension === ".pptm" ||
            extension === ".ppsx" ||
            extension === ".ppsm" ||
            extension === ".potx"
          ? "slide"
          : undefined;
  if (
    inferred === undefined ||
    (explicit !== undefined &&
      explicit !== inferred &&
      !(inferred === "sheet" && explicit === "base"))
  ) {
    throw new LocalExchangeError(
      `Cannot import ${fileName} as ${explicit ?? "an inferred Unit type"}.`,
      "UNSUPPORTED_IMPORT_FORMAT",
    );
  }
  return explicit ?? inferred;
}

/** Infer a supported export format from an output filename. */
export function inferExportFormat(outputPath: string): LocalExchangeFormat {
  const extension = extname(outputPath).toLowerCase();
  if (
    extension === ".xlsx" ||
    extension === ".csv" ||
    extension === ".tsv" ||
    extension === ".docx" ||
    extension === ".pptx"
  ) {
    return extension.slice(1) as LocalExchangeFormat;
  }
  throw new LocalExchangeError(
    `Export output must end in .xlsx, .csv, .tsv, .docx, or .pptx (received ${outputPath}).`,
    "UNSUPPORTED_EXPORT_FORMAT",
  );
}

/** Ensure the output format is supported by the selected Unit type. */
export function assertCompatibleExport(
  unitType: LocalExchangeUnitType,
  format: LocalExchangeFormat,
): void {
  const compatible =
    ((unitType === "sheet" || unitType === "base") &&
      (format === "xlsx" || format === "csv" || format === "tsv")) ||
    (unitType === "doc" && format === "docx") ||
    (unitType === "slide" && format === "pptx");
  if (!compatible) {
    throw new LocalExchangeError(
      `Cannot export a ${unitType} Unit as ${format}.`,
      "EXPORT_TYPE_MISMATCH",
    );
  }
}

export interface ImportWorktreeOfficeFileInput {
  readonly worktreeId: string;
  readonly spaceId: string;
  readonly parentNodeId: string | null;
  readonly name: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly unitType?: LocalExchangeUnitType;
  readonly idempotencyKey?: string;
}

export interface ImportTrunkOfficeFileInput {
  readonly spaceId: string;
  readonly parentNodeId: string | null;
  readonly name: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly unitType?: LocalExchangeUnitType;
  readonly idempotencyKey?: string;
}

export interface ImportedTrunkOfficeDocument extends CreatedDocument {
  readonly unitType: LocalExchangeUnitType;
}

export interface ExportOfficeFileInput {
  readonly worktreeId?: string;
  readonly unitId: string;
  readonly unitType: LocalExchangeUnitType;
  readonly outputPath: string;
  readonly revision?: number;
}

export interface ExportedOfficeFile {
  readonly bytes: Uint8Array;
  readonly format: LocalExchangeFormat;
}

/** Upload an Office file and create a new Unit inside a draft Worktree on the server. */
export async function importWorktreeOfficeFile(
  client: Pick<WorkspaceHttpClient, "request">,
  input: ImportWorktreeOfficeFileInput,
): Promise<WorktreeUnitDescriptor> {
  const resolvedType = inferImportUnitType(input.fileName, input.unitType);
  const query = buildImportQuery({
    spaceId: input.spaceId,
    parentNodeId: input.parentNodeId,
    name: input.name,
    unitType: resolvedType,
  });
  const form = buildUploadForm(input.bytes, input.fileName);
  const response = await client.request(
    `/api/worktrees/${encodeURIComponent(input.worktreeId)}/office-import?${query}`,
    {
      method: "POST",
      headers: {
        "Idempotency-Key": input.idempotencyKey ?? newIdempotencyKey(),
      },
      body: form,
    },
  );
  const raw = await readJson(response, "worktree office import");
  return narrowWorktreeUnit((raw as Record<string, unknown>).unit);
}

const TRUNK_IMPORT_ATTEMPT_LIMIT = 20;
const TRUNK_IMPORT_RETRY_DELAY_MS = 250;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function narrowCreatedOfficeNode(raw: unknown): {
  readonly resourceId: string;
  readonly nodeId: string;
} {
  const record = (raw ?? {}) as { node?: unknown };
  const node = (record.node ?? null) as Record<string, unknown> | null;
  const resource = (node?.resource ?? null) as Record<string, unknown> | null;
  const nodeId = typeof node?.id === "string" ? node.id : undefined;
  const resourceId = typeof resource?.id === "string" ? resource.id : undefined;
  if (nodeId === undefined || resourceId === undefined || resource?.kind !== "univer") {
    throw new WorkspaceApiError(
      "workspace office import returned a malformed node",
      502,
      "MALFORMED_CREATE",
    );
  }
  return { resourceId, nodeId };
}

/** Upload an Office file and create a published Trunk Unit directly on the server. */
export async function importTrunkOfficeFile(
  client: Pick<WorkspaceHttpClient, "request">,
  input: ImportTrunkOfficeFileInput,
): Promise<ImportedTrunkOfficeDocument> {
  const resolvedType = inferImportUnitType(input.fileName, input.unitType);
  const query = buildImportQuery({
    spaceId: input.spaceId,
    parentNodeId: input.parentNodeId,
    name: input.name,
    unitType: resolvedType,
  });
  const idempotencyKey = input.idempotencyKey ?? newIdempotencyKey();
  let created: { readonly resourceId: string; readonly nodeId: string } | undefined;
  for (let attempt = 1; ; attempt++) {
    const response = await client.request(`/api/resources/office-import?${query}`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: buildUploadForm(input.bytes, input.fileName),
    });
    if (response.status === 202) {
      if (attempt >= TRUNK_IMPORT_ATTEMPT_LIMIT) {
        throw new WorkspaceApiError(
          "workspace office import is still pending",
          504,
          "CREATE_PENDING",
        );
      }
      await delay(TRUNK_IMPORT_RETRY_DELAY_MS);
      continue;
    }
    created = narrowCreatedOfficeNode(await readJson(response, "resource office import"));
    break;
  }
  const opened = await openResource(client, created.resourceId);
  return {
    resourceId: created.resourceId,
    nodeId: created.nodeId,
    unitId: opened.unitId,
    unitType: resolvedType,
  };
}

/** Export a Worktree or Trunk Unit to Office file bytes via the Workspace Server. */
export async function exportOfficeFile(
  client: Pick<WorkspaceHttpClient, "request">,
  input: ExportOfficeFileInput,
): Promise<ExportedOfficeFile> {
  const format = inferExportFormat(input.outputPath);
  assertCompatibleExport(input.unitType, format);
  const params = new URLSearchParams({ format });
  if (input.revision !== undefined) {
    params.set("revision", String(input.revision));
  }
  const path =
    input.worktreeId === undefined
      ? `/api/units/${encodeURIComponent(input.unitId)}/export?${params}`
      : `/api/worktrees/${encodeURIComponent(input.worktreeId)}/units/${encodeURIComponent(input.unitId)}/export?${params}`;
  const response = await client.request(path, { method: "GET" });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string };
    };
    throw new WorkspaceApiError(
      `workspace office export failed: ${body.error?.message ?? response.statusText}`,
      response.status,
      body.error?.code ?? "WORKSPACE_ERROR",
    );
  }
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    format,
  };
}

function buildImportQuery(input: {
  readonly spaceId: string;
  readonly parentNodeId: string | null;
  readonly name: string;
  readonly unitType: LocalExchangeUnitType;
}): URLSearchParams {
  const params = new URLSearchParams({
    spaceId: input.spaceId,
    name: input.name,
    unitType: input.unitType,
  });
  if (input.parentNodeId !== null && input.parentNodeId !== "") {
    params.set("parentNodeId", input.parentNodeId);
  }
  return params;
}

function buildUploadForm(bytes: Uint8Array, fileName: string): FormData {
  const form = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  form.append("file", new Blob([copy]), basename(fileName) || "upload");
  return form;
}
