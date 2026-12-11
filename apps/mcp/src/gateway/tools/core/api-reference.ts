import {
  createStandardApiReference,
  type ApiReference,
  type ApiReferenceHintFormatter,
} from "@univer-cli/api-reference";

let reference: ApiReference | undefined;
/** The bundled Facade API index loads on first use and is shared by every request. */
export const apiReference = (): ApiReference => (reference ??= createStandardApiReference());

export const formatMcpApiHint: ApiReferenceHintFormatter = (context) => {
  switch (context.kind) {
    case "find-empty": {
      const hasFilter = context.unit !== undefined || (context.kinds?.length ?? 0) > 0;
      return hasFilter
        ? 'Try a shorter substring, relax the unit/kinds filter, or call api_show with ["<Class>"] to browse a whole class.'
        : 'Try a shorter substring, or call api_show with ["<Class>"] to browse a whole class.';
    }
    case "find-truncated":
      return 'Narrow with a longer substring, unit, or kinds in api_find, or call api_show with ["<symbol>"] for details.';
    case "show-class-footer":
      return `// full member docs: call api_show with ["${context.name}.<member>"]`;
    case "show-not-found":
      return context.result.owner
        ? `List all: call api_show with ["${context.result.owner}"]`
        : 'Call api_find to search indexed symbols, or api_show with ["<Class>"] to browse a class outline.';
  }
};
