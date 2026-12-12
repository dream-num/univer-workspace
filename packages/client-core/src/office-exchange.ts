import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { workspaceError } from "./errors.js";
import { isForkAddress, WorkspaceForkFeature } from "./fork.js";
import { isWorkspaceRecord, type AuthenticatedWorkspaceHttp } from "./http.js";
import type { WorkspaceUnitType } from "./space-model.js";
import { parseUnit, type WorkspaceUnit } from "./worktree-model.js";

export type WorkspaceExchangeUnitType = Exclude<WorkspaceUnitType, "board" | "pdf">;
export type WorkspaceExchangeExportFormat = "xlsx" | "csv" | "tsv" | "docx" | "pptx";

export interface WorkspaceUnitExchangeDependencies {
  readonly authenticatedHttp: AuthenticatedWorkspaceHttp;
  readonly onCreateUnit?: () => void;
  readonly signal?: AbortSignal;
}

export interface WorkspaceImportFileInput {
  readonly idempotencyKey?: string;
  readonly name?: string;
  readonly parentNodeId?: string;
  readonly sourcePath: string;
  readonly spaceId: string;
  readonly type?: WorkspaceExchangeUnitType;
  readonly worktreeId: string;
}

export interface WorkspaceImportFileResult {
  readonly committed: true;
  readonly name: string;
  readonly nodeId: string;
  readonly resourceId: string;
  readonly sourcePath: string;
  readonly type: WorkspaceExchangeUnitType;
  readonly unitId: string;
  readonly worktreeId: string;
}

export interface WorkspaceExportFileInput {
  readonly outputPath: string;
  readonly unitId: string;
  readonly worktreeId: string;
}

export interface WorkspaceExportFileResult {
  readonly outputPath: string;
  readonly type: WorkspaceExchangeUnitType;
  readonly unitId: string;
  readonly worktreeId: string;
}

export interface WorkspaceImportBufferInput extends Omit<WorkspaceImportFileInput, "sourcePath"> {
  readonly bytes: Uint8Array;
  /** Drives type inference and the default Unit name, like `sourcePath` for files. */
  readonly fileName: string;
}

export interface WorkspaceImportBufferResult extends Omit<WorkspaceImportFileResult, "sourcePath"> {
  readonly fileName: string;
}

export interface WorkspaceExportBufferInput {
  readonly format: WorkspaceExchangeExportFormat;
  readonly unitId: string;
  readonly worktreeId: string;
}

export interface WorkspaceExportBufferResult {
  readonly bytes: Uint8Array;
  readonly format: WorkspaceExchangeExportFormat;
  readonly type: WorkspaceExchangeUnitType;
  readonly unitId: string;
  readonly worktreeId: string;
}

export class WorkspaceUnitExchangeFeature {
  private readonly dependencies: WorkspaceUnitExchangeDependencies;

  public constructor(
    dependencies: AuthenticatedWorkspaceHttp | WorkspaceUnitExchangeDependencies,
  ) {
    this.dependencies =
      typeof dependencies === "function" ? { authenticatedHttp: dependencies } : dependencies;
  }

  public async importFile(input: WorkspaceImportFileInput): Promise<WorkspaceImportFileResult> {
    const bytes = new Uint8Array(await readFile(input.sourcePath));
    const { fileName: _fileName, ...imported } = await this.importBuffer({
      ...input,
      bytes,
      fileName: basename(input.sourcePath),
    });
    return { ...imported, sourcePath: input.sourcePath };
  }

  public async importBuffer(
    input: WorkspaceImportBufferInput,
  ): Promise<WorkspaceImportBufferResult> {
    const type = inferImportType(input.fileName, input.type);
    const explicitName = nonEmpty(input.name);
    const idempotencyKey = input.idempotencyKey ?? randomUUID();
    const http = await this.dependencies.authenticatedHttp();
    const query = new URLSearchParams({
      spaceId: input.spaceId,
      ...(input.parentNodeId === undefined ? {} : { parentNodeId: input.parentNodeId }),
      ...(explicitName === undefined ? {} : { name: explicitName }),
      ...(input.type === undefined ? {} : { unitType: input.type }),
    }).toString();
    const formBody = new FormData();
    formBody.append(
      "file",
      new Blob([new Uint8Array(input.bytes)], { type: "application/octet-stream" }),
      basename(input.fileName) || "import",
    );
    this.dependencies.signal?.throwIfAborted();
    this.dependencies.onCreateUnit?.();

    let created: WorkspaceUnit;
    if (isForkAddress(input.worktreeId)) {
      const fork = await new WorkspaceForkFeature(this.dependencies.authenticatedHttp).get(
        input.worktreeId,
      );
      const body = await http.json(`/api/forks/${encodeURIComponent(fork.id)}/office-import?${query}`, {
        formBody,
        idempotencyKey,
        method: "POST",
        ...(this.dependencies.signal === undefined ? {} : { signal: this.dependencies.signal }),
      });
      const worktreeId =
        isWorkspaceRecord(body["worktree"]) && typeof body["worktree"]["id"] === "string"
          ? body["worktree"]["id"]
          : "";
      if (worktreeId === "") {
        throw workspaceError(
          "workspace-result-mismatch",
          "Workspace import response did not include the fork Worktree ID.",
        );
      }
      created = parseUnit(body["unit"], worktreeId);
    } else {
      const body = await http.json(
        `/api/worktrees/${encodeURIComponent(input.worktreeId)}/office-import?${query}`,
        {
          formBody,
          idempotencyKey,
          method: "POST",
          ...(this.dependencies.signal === undefined ? {} : { signal: this.dependencies.signal }),
        },
      );
      created = parseUnit(body["unit"], input.worktreeId);
    }

    requireCreatedUnit(created, {
      ...input,
      ...(explicitName === undefined ? {} : { name: explicitName }),
      type,
    });
    return {
      committed: true,
      fileName: input.fileName,
      name: created.name,
      nodeId: created.nodeId,
      resourceId: created.resourceId,
      type,
      unitId: created.unitId,
      worktreeId: created.worktreeId,
    };
  }

  public async exportFile(input: WorkspaceExportFileInput): Promise<WorkspaceExportFileResult> {
    const format = inferExportFormat(input.outputPath);
    const exported = await this.exportBuffer({
      format,
      unitId: input.unitId,
      worktreeId: input.worktreeId,
    });
    await writeFile(input.outputPath, exported.bytes);
    return {
      outputPath: input.outputPath,
      type: exported.type,
      unitId: exported.unitId,
      worktreeId: input.worktreeId,
    };
  }

  public async exportBuffer(
    input: WorkspaceExportBufferInput,
  ): Promise<WorkspaceExportBufferResult> {
    const format = requireExportFormat(input.format);
    const http = await this.dependencies.authenticatedHttp();
    let resolvedWorktreeId = input.worktreeId;
    if (isForkAddress(input.worktreeId)) {
      const fork = await new WorkspaceForkFeature(this.dependencies.authenticatedHttp).get(
        input.worktreeId,
      );
      if (fork.worktree === null) {
        throw workspaceError("NOT_FOUND", "The fork has no open Worktree to export from.", {
          status: 404,
        });
      }
      resolvedWorktreeId = fork.worktree.id;
    }
    const query = new URLSearchParams({ format }).toString();
    const response = await http.request(
      `/api/worktrees/${encodeURIComponent(resolvedWorktreeId)}/units/${encodeURIComponent(input.unitId)}/export?${query}`,
      {
        acceptEncoding: "identity",
        method: "GET",
        ...(this.dependencies.signal === undefined ? {} : { signal: this.dependencies.signal }),
      },
    );
    const type = parseExportUnitType(response.headers.get("x-univer-unit-type"));
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      bytes,
      format,
      type,
      unitId: input.unitId,
      worktreeId: input.worktreeId,
    };
  }
}

function inferImportType(
  sourcePath: string,
  explicit?: WorkspaceExchangeUnitType,
): WorkspaceExchangeUnitType {
  const extension = extname(sourcePath).toLowerCase();
  if (
    extension === ".xls" ||
    extension === ".xlsx" ||
    extension === ".xlsm" ||
    extension === ".csv" ||
    extension === ".tsv"
  ) {
    if (explicit === undefined || explicit === "sheet" || explicit === "base") {
      return explicit ?? "sheet";
    }
  } else if (extension === ".doc" || extension === ".docx") {
    if (explicit === undefined || explicit === "doc") return "doc";
  } else if ([".ppt", ".pptx", ".pptm", ".ppsx", ".ppsm", ".potx"].includes(extension)) {
    if (explicit === undefined || explicit === "slide") return "slide";
  }
  throw workspaceError(
    "workspace-exchange-import-format-unsupported",
    `Cannot import ${sourcePath} as ${explicit ?? "an inferred Unit type"}.`,
  );
}

function inferExportFormat(outputPath: string): WorkspaceExchangeExportFormat {
  switch (extname(outputPath).toLowerCase()) {
    case ".xlsx":
      return "xlsx";
    case ".csv":
      return "csv";
    case ".tsv":
      return "tsv";
    case ".docx":
      return "docx";
    case ".pptx":
      return "pptx";
    default:
      throw workspaceError(
        "workspace-exchange-export-format-unsupported",
        "Export output must end in .xlsx, .csv, .tsv, .docx, or .pptx.",
      );
  }
}

function requireExportFormat(format: string): WorkspaceExchangeExportFormat {
  if (
    format === "xlsx" ||
    format === "csv" ||
    format === "tsv" ||
    format === "docx" ||
    format === "pptx"
  ) {
    return format;
  }
  throw workspaceError(
    "workspace-exchange-export-format-unsupported",
    "Export format must be xlsx, csv, tsv, docx, or pptx.",
  );
}

function parseExportUnitType(value: string | null): WorkspaceExchangeUnitType {
  if (value === "sheet" || value === "base" || value === "doc" || value === "slide") {
    return value;
  }
  throw workspaceError(
    "workspace-result-mismatch",
    "Workspace export response did not identify a valid Unit type.",
  );
}

function requireCreatedUnit(
  unit: WorkspaceUnit,
  input: Omit<WorkspaceImportFileInput, "sourcePath"> & {
    readonly name?: string;
    readonly type: WorkspaceExchangeUnitType;
  },
): asserts unit is WorkspaceUnit & { readonly nodeId: string } {
  if (
    // Through a fork the Unit lands in the fork's open Worktree, whose ID the request did not name.
    (unit.worktreeId !== input.worktreeId && !isForkAddress(input.worktreeId)) ||
    unit.source !== "worktree" ||
    unit.nodeId === null ||
    unit.type !== input.type ||
    (input.name !== undefined && unit.name !== input.name) ||
    unit.target?.spaceId !== input.spaceId ||
    unit.target.parentNodeId !== (input.parentNodeId ?? null)
  ) {
    throw workspaceError(
      "workspace-result-mismatch",
      "Workspace import response does not match the requested Unit.",
    );
  }
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
