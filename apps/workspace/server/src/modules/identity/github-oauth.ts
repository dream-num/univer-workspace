import { ApplicationError } from "../../middleware/errors.js";
import { createOAuthCallbackHostResolver } from "./oauth-callback.js";
import type { GitHubOAuthProvider } from "./identity.types.js";

export function createGitHubOAuthProvider(config: {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly callbackUrls: readonly string[];
  readonly allowedOrganizations?: readonly string[];
}): GitHubOAuthProvider {
  const allowedOrganizations = config.allowedOrganizations ?? [];
  const callbackUrlForHost = createOAuthCallbackHostResolver(config.callbackUrls);
  return {
    callbackUrlForHost,
    authorizationUrl(input) {
      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("client_id", config.clientId);
      url.searchParams.set("redirect_uri", input.callbackUrl);
      // user:email reads the verified primary address, which links a first GitHub sign-in to the
      // Workspace account that already owns that address.
      url.searchParams.set(
        "scope",
        allowedOrganizations.length > 0
          ? "read:user user:email read:org"
          : "read:user user:email"
      );
      url.searchParams.set("state", input.state);
      url.searchParams.set("code_challenge", input.codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url.toString();
    },

    async exchangeCode(code, codeVerifier, callbackUrl) {
      const tokenResponse = await fetch(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            code,
            redirect_uri: callbackUrl,
            code_verifier: codeVerifier,
          }),
        }
      );
      const tokenBody = (await tokenResponse.json()) as {
        readonly access_token?: unknown;
        readonly error_description?: unknown;
      };
      if (!tokenResponse.ok || typeof tokenBody.access_token !== "string") {
        throw oauthError(
          typeof tokenBody.error_description === "string"
            ? tokenBody.error_description
            : "GitHub did not issue an access token."
        );
      }

      const userResponse = await fetch("https://api.github.com/user", {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${tokenBody.access_token}`,
          "user-agent": "univer-workspace-example",
          "x-github-api-version": "2022-11-28",
        },
      });
      const user = (await userResponse.json()) as {
        readonly id?: unknown;
        readonly login?: unknown;
        readonly name?: unknown;
        readonly avatar_url?: unknown;
      };
      if (
        !userResponse.ok ||
        (typeof user.id !== "number" && typeof user.id !== "string") ||
        typeof user.login !== "string"
      ) {
        throw oauthError("GitHub user profile could not be loaded.");
      }
      if (allowedOrganizations.length > 0) {
        await requireAllowedOrganization(
          tokenBody.access_token,
          allowedOrganizations
        );
      }
      return {
        subject: String(user.id),
        username: user.login,
        displayName:
          typeof user.name === "string" && user.name.trim()
            ? user.name.trim()
            : user.login,
        avatarUrl:
          typeof user.avatar_url === "string" ? user.avatar_url : null,
        email: await verifiedPrimaryEmail(tokenBody.access_token),
      };
    },
  };
}

/**
 * The account's primary verified address, or its first verified address. Reading it is optional for
 * signing in, so a failed request reports no address instead of failing the login.
 */
async function verifiedPrimaryEmail(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch("https://api.github.com/user/emails", {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${accessToken}`,
        "user-agent": "univer-workspace-example",
        "x-github-api-version": "2022-11-28",
      },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    if (!Array.isArray(body)) return null;
    const verified = body.filter(
      (entry): entry is { email: string; primary?: boolean } =>
        typeof entry === "object" &&
        entry !== null &&
        (entry as { verified?: unknown }).verified === true &&
        typeof (entry as { email?: unknown }).email === "string"
    );
    const primary = verified.find((entry) => entry.primary === true) ?? verified[0];
    return primary ? primary.email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

async function requireAllowedOrganization(
  accessToken: string,
  allowedOrganizations: readonly string[]
): Promise<void> {
  for (const organization of allowedOrganizations) {
    const membershipResponse = await fetch(
      `https://api.github.com/user/memberships/orgs/${encodeURIComponent(organization)}`,
      {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${accessToken}`,
          "user-agent": "univer-workspace-example",
          "x-github-api-version": "2022-11-28",
        },
      }
    );
    if (membershipResponse.status === 404) continue;
    if (!membershipResponse.ok) {
      throw oauthError(
        `GitHub organization membership could not be verified (HTTP ${membershipResponse.status}).`
      );
    }
    const membership = (await membershipResponse.json()) as {
      readonly state?: unknown;
    };
    if (membership.state === "active") return;
  }
  throw new ApplicationError(
    "GITHUB_OAUTH_FAILED",
    403,
    `Your GitHub account must be an active member of ${allowedOrganizations.join(" or ")}.`
  );
}

function oauthError(message: string): ApplicationError {
  return new ApplicationError("GITHUB_OAUTH_FAILED", 502, message);
}
