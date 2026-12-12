import { randomUUID } from "node:crypto";
import { v5 } from "uuid";

/**
 * Local Office converters need the final Unit ID before submitting initialData.
 * The operation key is globally unique in Workspace. Derive the ID independently
 * and keep server allocation for all other creates, including arbitrary snapshots.
 */
export function unitIdForCreate(operationId: string, initialData?: Readonly<Record<string, unknown>>): string {
  if (initialData) {
    const expected = v5(`urn:univer:workspace:office:${operationId}`, v5.URL);
    if (initialData.id === expected) return expected;
  }
  return randomUUID();
}
