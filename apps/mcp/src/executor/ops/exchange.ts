import { WorkspaceUnitExchangeFeature } from "@univerjs/univer-workspace-client-core";
import type { OpContext } from "../context.js";

export function exchangeFeature(ctx: OpContext): WorkspaceUnitExchangeFeature {
  return new WorkspaceUnitExchangeFeature({
    authenticatedHttp: async () => ctx.http(),
    ...(ctx.onCreateUnit === undefined ? {} : { onCreateUnit: ctx.onCreateUnit }),
    signal: ctx.signal,
  });
}
