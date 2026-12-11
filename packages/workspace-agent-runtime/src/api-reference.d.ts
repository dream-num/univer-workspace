export declare const API_REFERENCE_FIND_MATCH_KINDS: readonly [
  'class',
  'interface',
  'enum',
  'type',
  'const',
  'method',
  'property',
  'getter',
  'setter',
  'enum-member',
];
export type WorkspaceApiFindKind = (typeof API_REFERENCE_FIND_MATCH_KINDS)[number];
export interface WorkspaceApiQuery {
  action: 'find' | 'show';
  queries: string[];
  unit?: 'sheet' | 'doc' | 'slide' | 'base' | 'board';
  kinds?: readonly WorkspaceApiFindKind[];
  limit?: number;
}
export declare class ApiReferenceInputError extends Error {}
export declare function queryWorkspaceApi(args: WorkspaceApiQuery): Promise<{ ok: true; operation: 'api'; result: unknown }>;
export declare function renderWorkspaceApiResult(args: unknown, value: unknown): string;
