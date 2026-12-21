/**
 * Resolves the callback URL registered for the origin that started an OAuth sign-in. An origin
 * without a registered callback returns null, so an unchecked Host never selects a callback URL.
 */
export function createOAuthCallbackResolver(
  callbackUrls: readonly string[]
): (origin: string) => string | null {
  const byOrigin = new Map(
    callbackUrls.map((callbackUrl) => [new URL(callbackUrl).origin, callbackUrl])
  );
  return (origin) => byOrigin.get(origin) ?? null;
}
