import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import {
  exportOfficeFile,
  importTrunkOfficeFile,
  importWorktreeOfficeFile,
  inferExportFormat,
  type LocalExchangeUnitType,
} from '@univerjs/univer-workspace-agent-runtime/workspace-exchange';
import { authorizedSessionPath } from '@univerjs/univer-workspace-agent-runtime/workspace-session-path';
import { importParameters, exportParameters } from './workspace-exchange-contract.js';
import { resolveToolSpace, type ToolBindings } from './tools.js';
import { SpaceError, type WorkspaceConnection } from './workspace.js';
import type { AgentEditing } from './editing.js';
import { referenceText } from './model.js';

/** Reuse the Workspace Server's synchronous Office exchange endpoints and Session path contract. */
export function registerExchangeTools(ctx: Context, workspace: WorkspaceConnection, bindings: ToolBindings, editing: AgentEditing) {
  const output = { schema: {}, render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }] };
  const session = (exec: ToolRunContext) => {
    if (!exec.agent?.session.id) throw new SpaceError(403, 'A native Agent Session is required.');
    return exec.agent.session.id;
  };
  const unitTypes = ['sheet', 'doc', 'slide', 'base'];
  const disposeImport = ctx.tools.register({
    name: 'univer_import', parameters: { ...importParameters }, output,
    description: 'Import an xls/xlsx/xlsm/csv/tsv/doc/docx/ppt/pptx/pptm/ppsx/ppsm/potx file from the native Session workspace via Workspace Server. Omit worktreeId to publish to trunk, or supply one to create a draft Unit.',
    async execute(args: any, exec: ToolRunContext) {
      const sessionId = session(exec);
      if (!args || typeof args.source !== 'string' || !args.source.trim() || typeof args.name !== 'string' || !args.name.trim()) throw new SpaceError(400, 'Provide a source file and document name.');
      if (args.worktreeId !== undefined && (typeof args.worktreeId !== 'string' || !args.worktreeId.trim())) throw new SpaceError(400, 'Provide a valid Worktree id.');
      if (args.unitType !== undefined && !unitTypes.includes(args.unitType)) throw new SpaceError(400, 'Invalid Unit type.');
      if (args.type !== undefined && args.type !== 'auto' && !unitTypes.includes(args.type)) throw new SpaceError(400, 'Invalid Unit type.');
      if (args.unitType && args.type && args.type !== 'auto' && args.unitType !== args.type) throw new SpaceError(400, 'unitType and type conflict.');
      if ((args.spaceId !== undefined && typeof args.spaceId !== 'string') || (args.parentNodeId !== undefined && typeof args.parentNodeId !== 'string') || (args.idempotencyKey !== undefined && (typeof args.idempotencyKey !== 'string' || !args.idempotencyKey.trim()))) throw new SpaceError(400, 'Invalid destination or idempotency key.');
      const identity = workspace.identitySignal;
      const signal = AbortSignal.any([exec.signal, identity]);
      const spaceId = await resolveToolSpace(workspace, bindings, sessionId, args.spaceId, signal);
      const source = await authorizedSessionPath(exec.agent?.session.header.cwd, args.source, true);
      signal.throwIfAborted();
      const key = args.idempotencyKey ?? createHash('sha256').update(`${sessionId}\0${exec.callId}`).digest('hex');
      const bytes = new Uint8Array(await readFile(source.path));
      const explicitType = (args.unitType ?? (args.type === 'auto' ? undefined : args.type)) as LocalExchangeUnitType | undefined;
      signal.throwIfAborted();
      const parent = args.parentNodeId ?? (args.spaceId === undefined || args.spaceId === bindings.currentSpace(sessionId) ? bindings.currentParent(sessionId) : '');
      const rawClient = {
        request: (path: string, init: RequestInit = {}) =>
          workspace.rawRequest(path, { ...init, signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal }),
      };
      if (args.worktreeId) {
        const status = await workspace.status();
        if (status.state !== 'connected' || !status.user?.id) throw new SpaceError(401, 'Sign in to Workspace first.');
        const unit = await importWorktreeOfficeFile(rawClient, {
          worktreeId: args.worktreeId,
          spaceId,
          parentNodeId: parent || null,
          name: args.name.trim(),
          fileName: basename(source.path),
          bytes,
          ...(explicitType === undefined ? {} : { unitType: explicitType }),
          idempotencyKey: key,
        });
        signal.throwIfAborted();
        return { ok: true, operation: 'import', status: 'done', sourcePath: args.source, ...unit, worktreeId: args.worktreeId, committedToSharedDocument: false };
      }
      const unit = await importTrunkOfficeFile(rawClient, {
        spaceId,
        parentNodeId: parent || null,
        name: args.name.trim(),
        fileName: basename(source.path),
        bytes,
        ...(explicitType === undefined ? {} : { unitType: explicitType }),
        idempotencyKey: key,
      });
      workspace.noteContentChanged();
      return {
        ok: true,
        operation: 'import',
        status: 'done',
        sourcePath: args.source,
        resourceId: unit.resourceId,
        nodeId: unit.nodeId,
        unitId: unit.unitId,
        unitType: unit.unitType,
        name: args.name.trim(),
        reference: referenceText({
          endpoint: workspace.endpoint,
          resourceId: unit.resourceId,
          nodeId: unit.nodeId,
          unitId: unit.unitId,
          name: args.name.trim(),
          type: unit.unitType,
        }),
      };
    },
    presentCall: () => ({ card: 'generic', title: 'Import Workspace document', kind: 'execute' }),
  });
  const disposeExport = ctx.tools.register({
    name: 'univer_export', parameters: { ...exportParameters }, output,
    description: 'Export a synchronized Workspace Unit to xlsx, csv, tsv, docx or pptx inside the native Session workspace.',
    async execute(args: any, exec: ToolRunContext) {
      const sessionId = session(exec);
      const outputPath = args?.output ?? args?.file;
      if (typeof outputPath !== 'string' || !outputPath.trim()) throw new SpaceError(400, 'Provide an output path.');
      if (args.revision !== undefined && (!Number.isSafeInteger(args.revision) || args.revision < 0)) throw new SpaceError(400, 'Invalid revision.');
      const unitId = args.unitId ?? args.unitID;
      const file = args.worktreeId ? await editing.draftTarget(sessionId, { ...args, unitId }, exec.signal) : unitId ? await bindings.resolve(sessionId, { unitId }, exec.signal) : bindings.currentFile(sessionId);
      if (!file || !unitTypes.includes(file.type)) throw new SpaceError(400, 'An exportable Workspace Unit is required.');
      if (args.type && args.type !== file.type) throw new SpaceError(409, 'The supplied type does not match this Unit.');
      const destination = await authorizedSessionPath(exec.agent?.session.header.cwd, outputPath, false);
      const format = inferExportFormat(destination.path);
      if (args.format && args.format !== format) throw new SpaceError(400, 'The format does not match the output extension.');
      const identity = workspace.identitySignal;
      const signal = AbortSignal.any([exec.signal, identity]);
      const rawClient = {
        request: (path: string, init: RequestInit = {}) =>
          workspace.rawRequest(path, { ...init, signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal }),
      };
      const exported = await exportOfficeFile(rawClient, {
        ...(args.worktreeId ? { worktreeId: args.worktreeId } : {}),
        unitId: file.unitId,
        unitType: file.type as LocalExchangeUnitType,
        outputPath: destination.path,
        ...(args.revision === undefined ? {} : { revision: args.revision }),
      });
      signal.throwIfAborted();
      await mkdir(dirname(destination.path), { recursive: true });
      await writeFile(destination.path, exported.bytes);
      return { ok: true, operation: 'export', status: 'done', file: outputPath, output: outputPath, unitId: file.unitId, unitID: file.unitId, unitType: file.type, format: exported.format, ...(args.worktreeId ? { worktreeId: args.worktreeId } : {}) };
    },
    presentCall: () => ({ card: 'generic', title: 'Export Workspace document', kind: 'execute' }),
  });
  return () => { disposeExport(); disposeImport(); };
}
