/**
 * Resolves the callback URL registered for the host that started an OAuth sign-in. A host without
 * a registered callback returns null, so an unchecked Host never selects a callback URL.
 */
export function createOAuthCallbackHostResolver(
  callbackUrls: readonly string[]
): (host: string) => string | null {
  const byOrigin = new Map(
    callbackUrls.map((callbackUrl) => [new URL(callbackUrl).host.toLowerCase(), callbackUrl])
  );
  return (host) => byOrigin.get(host.toLowerCase()) ?? null;
}
