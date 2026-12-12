import {
  API_REFERENCE_FIND_MATCH_KINDS,
  createStandardApiReference,
  renderFindResults,
  renderShowResults,
  type ApiReference,
  type ApiReferenceFindMatchKind,
  type ApiReferenceFindTermResult,
  type ApiReferenceHintFormatter,
  type ApiReferenceShowResult,
  type ApiReferenceUnit,
} from '@univer-cli/api-reference';

export { API_REFERENCE_FIND_MATCH_KINDS };
export type WorkspaceApiFindKind = ApiReferenceFindMatchKind;

export interface WorkspaceApiQuery {
  action: 'find' | 'show';
  queries: string[];
  unit?: 'sheet' | 'doc' | 'slide' | 'base' | 'board';
  kinds?: readonly WorkspaceApiFindKind[];
  limit?: number;
}

const VALID_UNITS = new Set<string>(['sheet', 'doc', 'slide', 'base', 'board']);
const VALID_KINDS = new Set<string>(API_REFERENCE_FIND_MATCH_KINDS);

export class ApiReferenceInputError extends Error {}
let reference: ApiReference | undefined;

export const formatWorkspaceApiHint: ApiReferenceHintFormatter = (context) => {
  switch (context.kind) {
    case 'find-empty': {
      const hasFilter = context.unit !== undefined || (context.kinds?.length ?? 0) > 0;
      return hasFilter
        ? 'Try a shorter substring, relax the unit/kinds filter, or call univer_api(action: "show", queries: ["<Class>"]) to browse a whole class.'
        : 'Try a shorter substring, or call univer_api(action: "show", queries: ["<Class>"]) to browse a whole class.';
    }
    case 'find-truncated':
      return 'Narrow with a longer substring, unit, or kinds in univer_api, or call univer_api(action: "show", queries: ["<symbol>"]) for details.';
    case 'show-class-footer':
      return `// full member docs: call univer_api(action: "show", queries: ["${context.name}.<member>"])`;
    case 'show-not-found': {
      const { result } = context;
      if (result.reason === 'type-member-unsupported') {
        const alias = result.ownerTypeAlias;
        return alias !== undefined &&
          (alias.doc !== undefined || (alias.references?.length ?? 0) > 0)
          ? `Full docs: call univer_api(action: "show", queries: ["${alias.name}"])`
          : '';
      }
      return result.owner
        ? `List all: call univer_api(action: "show", queries: ["${result.owner}"])`
        : 'Call univer_api(action: "find", queries: ["<keyword>"]) to search indexed symbols, or univer_api(action: "show", queries: ["<Class>"]) to browse a class outline.';
    }
  }
};

/** Shared implementation of the Workspace Agent's version-matched API lookup. */
export async function queryWorkspaceApi(args: WorkspaceApiQuery) {
  if (!args || !['find', 'show'].includes(args.action) || !Array.isArray(args.queries) ||
      args.queries.length === 0 || args.queries.some(query => typeof query !== 'string' || !query.trim()))
    throw new ApiReferenceInputError('univer_api requires an action and at least one non-empty query.');
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1))
    throw new ApiReferenceInputError('univer_api limit must be a positive integer.');
  if (args.unit !== undefined && !VALID_UNITS.has(args.unit))
    throw new ApiReferenceInputError('univer_api unit must be a supported Unit type.');
  if (args.kinds !== undefined && (!Array.isArray(args.kinds) || args.kinds.length === 0 ||
      args.kinds.some(kind => typeof kind !== 'string' || !VALID_KINDS.has(kind))))
    throw new ApiReferenceInputError('univer_api kinds must be a non-empty list of supported symbol kinds.');
  const api = (reference ??= createStandardApiReference());
  const result = args.action === 'show'
    ? api.show(args.queries)
    : api.find({
        terms: args.queries,
        ...(args.unit === undefined ? {} : { unit: args.unit as ApiReferenceUnit }),
        ...(args.kinds === undefined ? {} : { kinds: args.kinds }),
        ...(args.limit === undefined ? {} : { limit: args.limit }),
      });
  return { ok: true as const, operation: 'api' as const, result };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFindResultArray(items: readonly unknown[]): items is readonly ApiReferenceFindTermResult[] {
  return items.every(item =>
    isRecord(item) && typeof item.term === 'string' && Array.isArray(item.matches) &&
    typeof item.totalMatches === 'number' &&
    item.matches.every(match => isRecord(match) && typeof match.symbol === 'string' && typeof match.signature === 'string'),
  );
}

function isShowResultArray(items: readonly unknown[]): items is readonly ApiReferenceShowResult[] {
  return items.every(item =>
    isRecord(item) && (item.status === 'found' || item.status === 'not-found') && typeof item.symbol === 'string',
  );
}

/** Render a univer_api result envelope as compact model-facing text, falling back to JSON for legacy turns. */
export function renderWorkspaceApiResult(args: unknown, value: unknown): string {
  if (!isRecord(value) || value.ok !== true || value.operation !== 'api' || !Array.isArray(value.result)) {
    return JSON.stringify(value ?? {});
  }
  const query = isRecord(args) ? args : undefined;
  const action = query?.action === 'find' || query?.action === 'show' ? query.action : undefined;
  const unit = typeof query?.unit === 'string' && VALID_UNITS.has(query.unit) ? (query.unit as ApiReferenceUnit) : undefined;
  const kinds = Array.isArray(query?.kinds) && query.kinds.length > 0 &&
    query.kinds.every(kind => typeof kind === 'string' && VALID_KINDS.has(kind))
    ? (query.kinds as ApiReferenceFindMatchKind[])
    : undefined;
  try {
    if ((action === 'find' || action === undefined) && isFindResultArray(value.result)) {
      return renderFindResults(value.result, {
        ...(unit === undefined ? {} : { unit }),
        ...(kinds === undefined ? {} : { kinds }),
        hints: formatWorkspaceApiHint,
      });
    }
    if ((action === 'show' || action === undefined) && isShowResultArray(value.result)) {
      return renderShowResults(value.result, { hints: formatWorkspaceApiHint });
    }
  } catch {
    // Fall back to JSON for legacy/replayed envelopes with incompatible shapes.
  }
  return JSON.stringify(value);
}
