import { createSqliteRepositories } from "../../server/src/db/sqlite/open.js";
import { afterEach, describe, expect, it } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { openWorkspaceDatabase } from "../../server/src/db/sqlite/initialize.js";
import type { SqliteDatabase } from "../../server/src/db/sqlite/connection.js";
import type { EmailMessage } from "../../server/src/integrations/email/index.js";
import {
  createIdentityModule,
  type GitHubOAuthProvider,
  type IdentityModule,
} from "../../server/src/modules/identity/index.js";

const OAUTH_ORIGIN = "https://workspace.example.test";

const workspaces: SqliteDatabase[] = [];

afterEach(() => {
  for (const workspace of workspaces.splice(0)) workspace.close();
});

type OAuthIdentity = Awaited<
  ReturnType<GitHubOAuthProvider["exchangeCode"]>
>;

describe("sign-in account linking by verified email", () => {
  it("links a first GitHub sign-in to the account that already owns the address", async () => {
    const harness = await createHarness({
      github: () => ({
        subject: "gh-alice",
        username: "alice-gh",
        displayName: "Alice GitHub",
        avatarUrl: null,
        email: "alice@example.com",
      }),
    });
    const existing = await signInWithEmail(harness, "Alice@Example.com");

    const loggedIn = await providerLogin(harness.identity, "github", "github-code");

    expect(loggedIn.issuedSession?.view.user.id).toBe(existing.view.user.id);
    expect(tableCount(harness.database, "users")).toBe(1);
    expect(tableCount(harness.database, "external_identities")).toBe(1);
    expect(loggedIn.issuedSession?.view).toMatchObject({
      authenticationMethods: {
        email: "alice@example.com",
        externalIdentities: [{ provider: "github", providerUsername: "alice-gh" }],
      },
    });
    expect(userEmail(harness.database, existing.view.user.id)).toBe(
      "alice@example.com"
    );
    expect(tableCount(harness.database, "spaces")).toBe(1);
  });

  it("saves the verified address on a new provider account and reuses it for email sign-in", async () => {
    const harness = await createHarness({
      github: () => ({
        subject: "gh-bob",
        username: "bob-gh",
        displayName: "Bob",
        avatarUrl: null,
        email: "Bob@Example.com",
      }),
    });

    const created = await providerLogin(harness.identity, "github", "github-code");
    const userId = created.issuedSession!.view.user.id;

    expect(tableCount(harness.database, "users")).toBe(1);
    expect(userEmail(harness.database, userId)).toBe("bob@example.com");

    const emailLogin = await signInWithEmail(harness, "bob@example.com");
    expect(emailLogin.view.user.id).toBe(userId);
    expect(tableCount(harness.database, "users")).toBe(1);
    expect(tableCount(harness.database, "login_sessions")).toBe(2);
  });

  it("never rebinds a pre-existing provider account to another account with its address", async () => {
    let githubUser: OAuthIdentity = {
      subject: "gh-carol",
      username: "carol-gh",
      displayName: "Carol GitHub",
      avatarUrl: null,
      email: null,
    };
    const harness = await createHarness({ github: () => githubUser });

    // A pre-launch account: the GitHub identity exists but no address was recorded.
    const legacy = await providerLogin(harness.identity, "github", "legacy-code");
    const legacyUserId = legacy.issuedSession!.view.user.id;
    expect(userEmail(harness.database, legacyUserId)).toBeNull();

    // The same person independently signed up with the address by email before the launch.
    const emailAccount = await signInWithEmail(harness, "carol@example.com");
    expect(emailAccount.view.user.id).not.toBe(legacyUserId);

    // The provider now reports the verified address on the existing identity.
    githubUser = { ...githubUser, email: "carol@example.com" };
    const repeated = await providerLogin(harness.identity, "github", "repeat-code");

    expect(repeated.issuedSession!.view.user.id).toBe(legacyUserId);
    expect(tableCount(harness.database, "users")).toBe(2);
    expect(userEmail(harness.database, legacyUserId)).toBeNull();
    expect(userEmail(harness.database, emailAccount.view.user.id)).toBe(
      "carol@example.com"
    );
    expect(
      legacyIdentity(harness.database, "github", "gh-carol")
    ).toEqual({ user_id: legacyUserId });
    expect(
      await harness.identity.getSession(
        `${harness.identity.cookieName}=${emailAccount.cookieValue}`
      )
    ).toMatchObject({
      user: { id: emailAccount.view.user.id },
      authenticationMethods: { email: "carol@example.com" },
    });
  });

  it("fills a pre-existing provider account's address and merges a later provider into it", async () => {
    let googleUser: OAuthIdentity = {
      subject: "google-dana",
      username: "dana.g",
      displayName: "Dana",
      avatarUrl: null,
      email: null,
    };
    const harness = await createHarness({
      google: () => googleUser,
      github: () => ({
        subject: "gh-dana",
        username: "dana-gh",
        displayName: "Dana GitHub",
        avatarUrl: null,
        email: "dana@example.com",
      }),
    });

    const created = await providerLogin(harness.identity, "google", "google-code");
    const userId = created.issuedSession!.view.user.id;
    expect(userEmail(harness.database, userId)).toBeNull();

    googleUser = { ...googleUser, email: "dana@example.com" };
    await providerLogin(harness.identity, "google", "google-code-2");
    expect(userEmail(harness.database, userId)).toBe("dana@example.com");

    const merged = await providerLogin(harness.identity, "github", "github-code");

    expect(merged.issuedSession!.view.user.id).toBe(userId);
    expect(tableCount(harness.database, "users")).toBe(1);
    expect(tableCount(harness.database, "external_identities")).toBe(2);
    expect(merged.issuedSession?.view.authenticationMethods).toMatchObject({
      email: "dana@example.com",
      externalIdentities: [
        { provider: "github", providerUsername: "dana-gh" },
        { provider: "google", providerUsername: "dana.g" },
      ],
    });
  });

  it("does not replace the provider identity an account already has", async () => {
    let githubUser: OAuthIdentity = {
      subject: "gh-one",
      username: "gh-one",
      displayName: "One",
      avatarUrl: null,
      email: null,
    };
    const harness = await createHarness({ github: () => githubUser });
    const account = await signInWithEmail(harness, "erin@example.com");
    const cookie = `${harness.identity.cookieName}=${account.cookieValue}`;

    const link = await harness.identity.startGitHubOAuth({
      intent: "link",
      returnTo: "/",
      cookieHeader: cookie,
      origin: OAUTH_ORIGIN,
    });
    await harness.identity.finishGitHubOAuth({
      code: "link-code",
      state: new URL(link.authorizationUrl).searchParams.get("state"),
      providerError: undefined,
      oauthCookieHeader: `${harness.identity.githubOAuthCookieName}=${link.cookieValue}`,
      sessionCookieHeader: cookie,
      origin: OAUTH_ORIGIN,
    });

    githubUser = {
      subject: "gh-two",
      username: "gh-two",
      displayName: "Two",
      avatarUrl: null,
      email: "erin@example.com",
    };
    const loggedIn = await providerLogin(harness.identity, "github", "github-code");

    expect(loggedIn.issuedSession!.view.user.id).toBe(account.view.user.id);
    expect(tableCount(harness.database, "external_identities")).toBe(1);
    expect(
      harness.database
        .prepare(
          "SELECT provider_subject, provider_username FROM external_identities"
        )
        .get()
    ).toEqual({ provider_subject: "gh-one", provider_username: "gh-one" });
  });

  it("counts a verified address as a sign-in method when unlinking", async () => {
    const harness = await createHarness({
      google: () => ({
        subject: "google-frank",
        username: "frank.g",
        displayName: "Frank",
        avatarUrl: null,
        email: "frank@example.com",
      }),
    });
    const loggedIn = await providerLogin(harness.identity, "google", "google-code");
    const cookie = `${harness.identity.cookieName}=${loggedIn.issuedSession!.cookieValue}`;

    expect(await harness.identity.unlinkGoogle(cookie)).toMatchObject({
      authenticationMethods: { email: "frank@example.com", externalIdentities: [] },
    });

    harness.advance(61_000);
    const emailLogin = await signInWithEmail(harness, "frank@example.com");
    expect(emailLogin.view.user.id).toBe(loggedIn.issuedSession!.view.user.id);
  });

  it("keeps a provider link when email sign-in is disabled", async () => {
    const harness = await createHarness({
      emailAuthEnabled: false,
      google: () => ({
        subject: "google-grace",
        username: "grace.g",
        displayName: "Grace",
        avatarUrl: null,
        email: "grace@example.com",
      }),
    });
    const loggedIn = await providerLogin(harness.identity, "google", "google-code");
    const cookie = `${harness.identity.cookieName}=${loggedIn.issuedSession!.cookieValue}`;

    await expect(harness.identity.unlinkGoogle(cookie)).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
    });
  });
});

interface Harness {
  readonly database: DatabaseSync;
  readonly identity: IdentityModule;
  readonly sent: EmailMessage[];
  readonly advance: (milliseconds: number) => void;
}

async function createHarness(options: {
  readonly github?: () => OAuthIdentity;
  readonly google?: () => OAuthIdentity;
  readonly emailAuthEnabled?: boolean;
}): Promise<Harness> {
  const workspace = openWorkspaceDatabase(":memory:");
  workspaces.push(workspace);
  const sent: EmailMessage[] = [];
  let currentTime = 1_000_000;
  const identity = createIdentityModule({
    repository: createSqliteRepositories(workspace).identity,
    sessionTtlMs: 60_000,
    emailSender: {
      send: async (message) => {
        sent.push(message);
      },
    },
    ...(options.github
      ? {
          githubOAuthProvider: providerReturning(options.github),
        }
      : {}),
    ...(options.google
      ? {
          googleOAuthProvider: providerReturning(options.google),
        }
      : {}),
    ...(options.emailAuthEnabled === false ? { emailAuthEnabled: false } : {}),
    oauthStateSecret: "test-oauth-state-secret",
    now: () => currentTime,
  });
  await identity.initialize();
  return {
    database: workspace.connection,
    identity,
    sent,
    advance: (milliseconds) => {
      currentTime += milliseconds;
    },
  };
}

function providerReturning(current: () => OAuthIdentity): GitHubOAuthProvider {
  return {
    callbackUrlFor: (origin) => `${origin}/oauth/callback`,
    authorizationUrl: ({ state, codeChallenge }) =>
      `https://provider.example/authorize?state=${state}&code_challenge=${codeChallenge}`,
    async exchangeCode() {
      return current();
    },
  };
}

async function providerLogin(
  identity: IdentityModule,
  provider: "github" | "google",
  code: string
) {
  const start =
    provider === "github"
      ? await identity.startGitHubOAuth({
          intent: "login",
          returnTo: "/",
          cookieHeader: undefined,
          origin: OAUTH_ORIGIN,
        })
      : await identity.startGoogleOAuth({
          intent: "login",
          returnTo: "/",
          cookieHeader: undefined,
          origin: OAUTH_ORIGIN,
        });
  const oauthCookieHeader = `${
    provider === "github"
      ? identity.githubOAuthCookieName
      : identity.googleOAuthCookieName
  }=${start.cookieValue}`;
  const input = {
    code,
    state: new URL(start.authorizationUrl).searchParams.get("state"),
    providerError: undefined,
    oauthCookieHeader,
    sessionCookieHeader: undefined,
    origin: OAUTH_ORIGIN,
  };
  return provider === "github"
    ? identity.finishGitHubOAuth(input)
    : identity.finishGoogleOAuth(input);
}

async function signInWithEmail(harness: Harness, email: string) {
  await harness.identity.requestEmailLoginCode({ email });
  return harness.identity.loginWithEmailCode({
    email,
    code: codeFrom(harness.sent[harness.sent.length - 1]!),
  });
}

function codeFrom(message: EmailMessage): string {
  const match = message.text.match(/\b([0-9]{6})\b/u);
  if (!match?.[1]) throw new Error("The message does not contain a code.");
  return match[1];
}

function tableCount(database: DatabaseSync, table: string): number {
  const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as {
    readonly count: number;
  };
  return row.count;
}

function userEmail(database: DatabaseSync, userId: string): string | null {
  const row = database
    .prepare("SELECT email FROM users WHERE id = ?")
    .get(userId) as { readonly email: string | null };
  return row.email;
}

function legacyIdentity(
  database: DatabaseSync,
  provider: string,
  subject: string
): { readonly user_id: string } {
  return database
    .prepare(
      "SELECT user_id FROM external_identities WHERE provider = ? AND provider_subject = ?"
    )
    .get(provider, subject) as { readonly user_id: string };
}
