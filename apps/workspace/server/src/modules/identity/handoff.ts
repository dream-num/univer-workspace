import { ApplicationError } from "../../middleware/errors.js";
import type { Reader } from "./identity.service.js";

/** Grants nothing by itself: every request looks its claim code up. */
export const HANDOFF_COOKIE = "workspace_handoff";

const HANDOFF_CODE = new RegExp(`(?:^|;\\s*)${HANDOFF_COOKIE}=([A-Za-z0-9_-]{22})\\s*(?:;|$)`, "u");

export function readHandoffCode(cookieHeader: string | undefined): string | null {
  return HANDOFF_CODE.exec(cookieHeader ?? "")?.[1] ?? null;
}

/** Falls back to read-only agent preview when a signed-in reader lacks direct access (404). */
export async function readWithPreviewFallback<T>(
  reader: { readonly userId: string; readonly previewUserId?: string | undefined },
  read: (userId: string) => Promise<T>,
): Promise<T> {
  try {
    return await read(reader.userId);
  } catch (error) {
    if (reader.previewUserId !== undefined && error instanceof ApplicationError && error.status === 404) {
      return await read(reader.previewUserId);
    }
    throw error;
  }
}
