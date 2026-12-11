import type {
  ApiClassDeclaration,
  ApiInterfaceDeclaration,
  ApiReferenceShowDeclarationResult,
  ApiReferenceShowResult,
} from "@univer-cli/api-reference";
import { z } from "zod";
import { decodeCursor, encodeCursor, fitsPage, resultTooLarge } from "../../paging.js";
import { readOnlyAnnotations, type ToolDefinition } from "../definition.js";
import { apiReference } from "./api-reference.js";

const inputSchema = z.object({
  symbols: z
    .array(z.string().min(1))
    .min(1)
    .describe(
      "Exact API symbols: a class (FRange), a member (FRange.setValues), a type, or a type member (ICellData.v).",
    ),
  cursor: z
    .string()
    .optional()
    .describe(
      "The cursor of a truncated result. Repeat the call with the same symbols to continue.",
    ),
});

// A class or interface declaration is paged member by member (own members, then inherited groups);
// every other result is kept whole.
interface Unit {
  readonly result: number;
  // -1 = whole result, 0 = own declaration.members, >= 1 = inherited[section - 1].members
  readonly section: number;
  readonly member: number;
}

type MemberDeclarationResult = ApiReferenceShowDeclarationResult & {
  readonly declaration: ApiClassDeclaration | ApiInterfaceDeclaration;
};

function isMemberDeclaration(result: ApiReferenceShowResult): result is MemberDeclarationResult {
  return (
    result.status === "found" &&
    result.target === "declaration" &&
    (result.declaration.kind === "class" || result.declaration.kind === "interface")
  );
}

function unitsOf(results: readonly ApiReferenceShowResult[]): Unit[] {
  return results.flatMap((result, index) => {
    if (!isMemberDeclaration(result)) {
      return [{ result: index, section: -1, member: -1 }];
    }
    const own = result.declaration.members.map((_, m) => ({
      result: index,
      section: 0,
      member: m,
    }));
    const inherited = (result.inherited ?? []).flatMap((group, g) =>
      group.members.map((_, m) => ({
        result: index,
        section: g + 1,
        member: m,
      })),
    );
    const members = [...own, ...inherited];
    return members.length === 0 ? [{ result: index, section: -1, member: -1 }] : members;
  });
}

// Pages of one class or interface repeat its header (declaration metadata, lineage, documentation)
// and carry a slice of its own and inherited members.
function assemble(results: readonly ApiReferenceShowResult[], units: readonly Unit[]) {
  const picked = new Set(
    units.map((u) => `${String(u.result)}:${String(u.section)}:${String(u.member)}`),
  );
  const whole = new Set(units.filter((u) => u.section === -1).map((u) => u.result));
  return results.flatMap((result, index) => {
    if (whole.has(index)) return [result];
    if (!isMemberDeclaration(result)) return [];
    const ownMembers = result.declaration.members.filter((_, m) =>
      picked.has(`${String(index)}:0:${String(m)}`),
    );
    const inherited = result.inherited
      ?.map((group, g) => ({
        ...group,
        members: group.members.filter((_, m) =>
          picked.has(`${String(index)}:${String(g + 1)}:${String(m)}`),
        ),
      }))
      .filter((group) => group.members.length > 0);
    if (ownMembers.length === 0 && (inherited === undefined || inherited.length === 0)) {
      return [];
    }
    const { inherited: _ignoredInherited, ...rest } = result;
    return [
      {
        ...rest,
        declaration: { ...result.declaration, members: ownMembers },
        ...(inherited && inherited.length > 0 ? { inherited } : {}),
      },
    ];
  });
}

export const apiShowTool: ToolDefinition = {
  name: "api_show",
  toolset: "core",
  scope: "read",
  title: "Show Facade API details",
  description:
    "Show exact declarations, JSDoc, overloads and related types for Univer Facade API symbols from the offline reference. A class result lists all its members and can be long: the result then has truncated: true and a cursor, and calling api_show again with the same symbols and that cursor returns the next members of the class. An unknown symbol returns status not-found with suggestions.",
  inputSchema,
  outputSchema: z.object({
    results: z.array(
      z.looseObject({
        status: z.enum(["found", "not-found"]),
        symbol: z.string(),
        target: z.enum(["declaration", "member", "enum-member"]).optional(),
      }),
    ),
    truncated: z.boolean().optional(),
    cursor: z.string().optional(),
  }),
  annotations: readOnlyAnnotations,
  async run(_context, args) {
    const { symbols, cursor } = inputSchema.parse(args);
    const results = JSON.parse(
      JSON.stringify(apiReference().show(symbols)),
    ) as ApiReferenceShowResult[];
    const units = unitsOf(results);
    const start = decodeCursor(cursor, "api_show", { symbols }, units.length);
    // The largest prefix of the remaining units that still fits one page.
    let low = start;
    let high = units.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fitsPage({ results: assemble(results, units.slice(start, middle)) })) low = middle;
      else high = middle - 1;
    }
    if (low === start && start < units.length) {
      throw resultTooLarge(
        "api_show",
        "A single symbol is larger than one page; request a narrower symbol such as a member.",
      );
    }
    const page = { results: assemble(results, units.slice(start, low)) };
    return {
      output:
        low < units.length
          ? { ...page, truncated: true, cursor: encodeCursor("api_show", { symbols }, low) }
          : page,
      repo: null,
    };
  },
};
