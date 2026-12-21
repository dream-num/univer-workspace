import { createSqliteRepositories } from "../../server/src/db/sqlite/open.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openWorkspaceDatabase } from "../../server/src/db/sqlite/initialize.js";
import {
  createIdentityModule,
  type DiscordOAuthProvider,
  type GitHubOAuthProvider,
  type GoogleOAuthProvider,
} from "../../server/src/modules/identity/index.js";

import { expectSessionSource } from "../fixtures/session-source.js";

const OAUTH_ORIGIN = "https://workspace.example.test";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("identity", () => {
  it("creates the user, credential, personal space, and session atomically", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const identity = createIdentityModule({
      repository: createSqliteRepositories(database).identity,
      sessionTtlMs: 60_000,
      now: () => 1_000,
    });
    await identity.initialize();

    try {
      const issued = await identity.registerWithPassword({
        username: "alice",
        displayName: "Alice",
        password: "correct horse battery staple",
      });

      expectSessionSource(database.connection, issued.cookieValue, "browser");
      expect(issued.view).not.toHaveProperty("writeSource");
      expect(issued.view).toMatchObject({
        authenticated: true,
        user: {
          username: "alice",
          displayName: "Alice",
        },
        authenticationMethods: {
          password: true,
          externalIdentities: [],
        },
      });
      expect(tableCount(database, "users")).toBe(1);
      expect(tableCount(database, "password_credentials")).toBe(1);
      expect(tableCount(database, "spaces")).toBe(1);
      expect(tableCount(database, "login_sessions")).toBe(1);

      const space = database.connection
        .prepare("SELECT type, owner_user_id FROM spaces")
        .get() as { readonly type: string; readonly owner_user_id: string };
      expect(space).toEqual({
        type: "personal",
        owner_user_id: issued.view.user.id,
      });

      await expect(
        identity.registerWithPassword({
          username: "ALICE",
          displayName: "Another Alice",
          password: "another secure password",
        })
      ).rejects.toMatchObject({
        code: "USERNAME_TAKEN",
        status: 409,
      });
      expect(tableCount(database, "users")).toBe(1);
      expect(tableCount(database, "spaces")).toBe(1);
    } finally {
      database.close();
    }
  });

  it("persists sessions across application restarts and invalidates them on logout", async () => {
    const directory = mkdtempSync(join(tmpdir(), "univer-workspace-"));
    temporaryDirectories.push(directory);
    const filename = join(directory, "product.sqlite");
    const firstDatabase = openWorkspaceDatabase(filename);
    const firstIdentity = createIdentityModule({
      repository: createSqliteRepositories(firstDatabase).identity,
      sessionTtlMs: 60_000,
      now: () => 1_000,
    });
    await firstIdentity.initialize();
    const issued = await firstIdentity.registerWithPassword({
      username: "bob",
      displayName: "Bob",
      password: "correct horse battery staple",
    });
    const cookie = `${firstIdentity.cookieName}=${issued.cookieValue}`;
    firstDatabase.close();

    const secondDatabase = openWorkspaceDatabase(filename);
    try {
      const secondIdentity = createIdentityModule({
        repository: createSqliteRepositories(secondDatabase).identity,
        sessionTtlMs: 60_000,
        now: () => 2_000,
      });
      await secondIdentity.initialize();
      const restoredSession = await secondIdentity.getSession(cookie);
      expect(restoredSession).toMatchObject({
        authenticated: true,
        user: { username: "bob" },
      });
      expect(restoredSession).not.toHaveProperty("user.sessionId");
      expect(restoredSession).not.toHaveProperty("user.secretHash");
      expect(restoredSession).not.toHaveProperty("user.expiresAt");
      expect(
        await secondIdentity.getSession(
          `${secondIdentity.cookieName}=${issued.cookieValue}tampered`
        )
      ).toEqual({
        authenticated: false,
        githubOAuthEnabled: false,
        googleOAuthEnabled: false,
        discordOAuthEnabled: false,
        passwordAuthEnabled: true,
        emailAuthEnabled: false,
        guestAuthEnabled: true,
      });

      await secondIdentity.logout(cookie);
      expect(await secondIdentity.getSession(cookie)).toEqual({
        authenticated: false,
        githubOAuthEnabled: false,
        googleOAuthEnabled: false,
        discordOAuthEnabled: false,
        passwordAuthEnabled: true,
        emailAuthEnabled: false,
        guestAuthEnabled: true,
      });
    } finally {
      secondDatabase.close();
    }
  });

  it("authenticates a registered user with their password", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const identity = createIdentityModule({
      repository: createSqliteRepositories(database).identity,
      sessionTtlMs: 60_000,
    });
    await identity.initialize();

    try {
      await identity.registerWithPassword({
        username: "carol",
        displayName: "Carol",
        password: "correct horse battery staple",
      });

      await expect(
        identity.loginWithPassword({
          username: "Carol",
          password: "correct horse battery staple",
        }, "browser")
      ).resolves.toMatchObject({
        view: {
          authenticated: true,
          user: { username: "carol" },
        },
      });
      await expect(
        identity.loginWithPassword({
          username: "carol",
          password: "wrong password",
        }, "browser")
      ).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
        status: 401,
      });
    } finally {
      database.close();
    }
  });

  it("keeps disjoint concurrent profile edits", async () => {
    const database = openWorkspaceDatabase(":memory:");
    try {
      const identity = createIdentityModule({ repository: createSqliteRepositories(database).identity, sessionTtlMs: 60_000 });
      await identity.initialize();
      const issued = await identity.registerWithPassword({ username: "owner", displayName: "Owner", password: "correct horse battery staple" });
      const cookie = `${identity.cookieName}=${issued.cookieValue}`;
      await Promise.all([
        identity.updateCurrentUser(cookie, { displayName: "Updated" }),
        identity.updateCurrentUser(cookie, { avatarUrl: "https://example.test/profile.png" }),
      ]);
      expect(await identity.getSession(cookie)).toMatchObject({ user: { displayName: "Updated", avatarUrl: "https://example.test/profile.png" } });
    } finally {
      database.close();
    }
  });

  it("hands an approved browser identity to the CLI through a one-time device code", async () => {
    const database = openWorkspaceDatabase(":memory:");
    let currentTime = 1_000;
    const identity = createIdentityModule({
      repository: createSqliteRepositories(database).identity,
      sessionTtlMs: 60_000,
      now: () => currentTime,
    });
    await identity.initialize();

    try {
      const browserSession = await identity.registerWithPassword({
        username: "device-user",
        displayName: "Device User",
        password: "correct horse battery staple",
      });
      const browserCookie = `${identity.cookieName}=${browserSession.cookieValue}`;
      const started = await identity.startCliAuthorization();

      expect(started).toMatchObject({
        userCode: expect.stringMatching(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/u),
        verificationUri: "/cli-login",
        verificationUriComplete: `/cli-login?userCode=${started.userCode}`,
        expiresIn: 600,
        interval: 2,
      });
      expect(await identity.exchangeCliAuthorization(started.deviceCode)).toEqual({
        status: "pending",
      });
      expect(
        await identity.approveCliAuthorization(
          browserCookie,
          started.userCode.toLowerCase().replace("-", "")
        )
      ).toMatchObject({ user: { username: "device-user" } });

      const firstExchange = identity.exchangeCliAuthorization(started.deviceCode);
      await expect(identity.exchangeCliAuthorization(started.deviceCode)).rejects.toMatchObject({
        code: "CLI_AUTHORIZATION_INVALID",
      });
      const exchanged = await firstExchange;
      expect(exchanged).toMatchObject({
        status: "authorized",
        issuedSession: { view: { user: { username: "device-user" } } },
      });
      if (exchanged.status !== "authorized") throw new Error("Missing authorized session");
      expectSessionSource(database.connection, exchanged.issuedSession.cookieValue, "agent");
      expect(tableCount(database, "login_sessions")).toBe(2);
      await expect(identity.exchangeCliAuthorization(started.deviceCode)).rejects.toThrowError(expect.objectContaining({ code: "CLI_AUTHORIZATION_INVALID" }));

      const expiring = await identity.startCliAuthorization();
      currentTime += 10 * 60 * 1000;
      await expect(identity.exchangeCliAuthorization(expiring.deviceCode)).rejects.toThrowError(expect.objectContaining({ code: "CLI_AUTHORIZATION_EXPIRED" }));
    } finally {
      database.close();
    }
  });

  it("changes the current user's password", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const identity = createIdentityModule({
      repository: createSqliteRepositories(database).identity,
      sessionTtlMs: 60_000,
    });
    await identity.initialize();

    try {
      const issued = await identity.registerWithPassword({
        username: "dana",
        displayName: "Dana",
        password: "original secure password",
      });
      const cookie = `${identity.cookieName}=${issued.cookieValue}`;

      await expect(
        identity.changePassword(cookie, {
          currentPassword: "incorrect password",
          newPassword: "replacement secure password",
        })
      ).rejects.toMatchObject({
        code: "INVALID_CURRENT_PASSWORD",
        status: 400,
      });

      await identity.changePassword(cookie, {
        currentPassword: "original secure password",
        newPassword: "replacement secure password",
      });

      await expect(
        identity.loginWithPassword({
          username: "dana",
          password: "original secure password",
        }, "browser")
      ).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
      });
      await expect(
        identity.loginWithPassword({
          username: "dana",
          password: "replacement secure password",
        }, "browser")
      ).resolves.toMatchObject({
        view: { user: { username: "dana" } },
      });
      expect(await identity.getSession(cookie)).toMatchObject({
        authenticated: true,
      });
    } finally {
      database.close();
    }
  });

  it("selects the OAuth callback of the origin that started sign-in", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const callbacks = [
      "https://one.example.test/api/auth/github/callback",
      "https://two.example.test/api/auth/github/callback",
    ];
    const provider: GitHubOAuthProvider = {
      callbackUrlFor: (origin) =>
        callbacks.find((callback) => new URL(callback).origin === origin) ?? null,
      authorizationUrl: ({ state, codeChallenge, callbackUrl }) =>
        `https://github.example/authorize?state=${state}&code_challenge=${codeChallenge}&redirect_uri=${encodeURIComponent(callbackUrl)}`,
      async exchangeCode() {
        return {
          subject: "301",
          username: "multihost",
          displayName: "Multi Host",
          avatarUrl: null,
        };
      },
    };
    const identity = createIdentityModule({
      repository: createSqliteRepositories(database).identity,
      sessionTtlMs: 60_000,
      githubOAuthProvider: provider,
      oauthStateSecret: "test-oauth-state-secret",
      now: () => 1_000,
    });
    await identity.initialize();

    try {
      const login = await identity.startGitHubOAuth({
        intent: "login",
        returnTo: "/",
        cookieHeader: undefined,
        origin: "https://two.example.test",
      });
      expect(new URL(login.authorizationUrl).searchParams.get("redirect_uri")).toBe(callbacks[1]);
      const state = new URL(login.authorizationUrl).searchParams.get("state");
      const cookieHeader = `${identity.githubOAuthCookieName}=${login.cookieValue}`;
      await expect(
        identity.finishGitHubOAuth({
          code: "code",
          state,
          providerError: undefined,
          oauthCookieHeader: cookieHeader,
          sessionCookieHeader: undefined,
          origin: "https://one.example.test",
        }),
      ).rejects.toMatchObject({ code: "GITHUB_OAUTH_FAILED", status: 400 });
      const finished = await identity.finishGitHubOAuth({
        code: "code",
        state,
        providerError: undefined,
        oauthCookieHeader: cookieHeader,
        sessionCookieHeader: undefined,
        origin: "https://two.example.test",
      });
      expect(finished.issuedSession?.view.user.username).toBe("multihost");
      await expect(
        identity.startGitHubOAuth({
          intent: "login",
          returnTo: "/",
          cookieHeader: undefined,
          origin: "https://three.example.test",
        }),
      ).rejects.toMatchObject({ code: "GITHUB_OAUTH_UNAVAILABLE", status: 503 });
    } finally {
      database.close();
    }
  });

  it("logs in, links, and safely unlinks GitHub identities", async () => {
    const database = openWorkspaceDatabase(":memory:");
    let githubUser = {
      subject: "101",
      username: "octocat",
      displayName: "The Octocat",
      avatarUrl: "https://avatars.example/octocat.png",
    };
    const provider: GitHubOAuthProvider = {
      callbackUrlFor: (origin) => `${origin}/api/auth/github/callback`,
      authorizationUrl: ({ state, codeChallenge }) =>
        `https://github.example/authorize?state=${state}&code_challenge=${codeChallenge}`,
      async exchangeCode() {
        return githubUser;
      },
    };
    const discordProvider: DiscordOAuthProvider = {
      callbackUrlFor: (origin) => `${origin}/api/auth/discord/callback`,
      authorizationUrl: ({ state, codeChallenge }) =>
        `https://discord.example/authorize?state=${state}&code_challenge=${codeChallenge}`,
      async exchangeCode() {
        return {
          subject: "discord-101",
          username: "octocat-discord",
          displayName: "Octocat on Discord",
          avatarUrl: null,
        };
      },
    };
    const identity = createIdentityModule({
      repository: createSqliteRepositories(database).identity,
      sessionTtlMs: 60_000,
      githubOAuthProvider: provider,
      discordOAuthProvider: discordProvider,
      oauthStateSecret: "test-oauth-state-secret",
      now: () => 1_000,
    });
    await identity.initialize();

    try {
      const login = await identity.startGitHubOAuth({
        intent: "login",
        returnTo: "/worktrees",
        cookieHeader: undefined,
        origin: OAUTH_ORIGIN,
      });
      const loginState = new URL(login.authorizationUrl).searchParams.get(
        "state"
      );
      const loggedIn = await identity.finishGitHubOAuth({
        code: "login-code",
        state: loginState,
        providerError: undefined,
        oauthCookieHeader: `${identity.githubOAuthCookieName}=${login.cookieValue}`,
        sessionCookieHeader: undefined,
        origin: OAUTH_ORIGIN,
      });
      expectSessionSource(database.connection, loggedIn.issuedSession!.cookieValue, "browser");
      expect(loggedIn.returnTo).toBe("/worktrees");
      expect(loggedIn.issuedSession?.view).toMatchObject({
        user: { username: "octocat", displayName: "The Octocat" },
        authenticationMethods: {
          password: false,
          externalIdentities: [
            { provider: "github", providerUsername: "octocat" },
          ],
        },
      });
      const repeatLogin = await identity.startGitHubOAuth({ intent: "login", returnTo: "/worktrees", cookieHeader: undefined, origin: OAUTH_ORIGIN });
      const repeated = await identity.finishGitHubOAuth({
        code: "repeat-code",
        state: new URL(repeatLogin.authorizationUrl).searchParams.get("state"),
        providerError: undefined,
        oauthCookieHeader: `${identity.githubOAuthCookieName}=${repeatLogin.cookieValue}`,
        sessionCookieHeader: undefined,
        origin: OAUTH_ORIGIN,
      });
      expectSessionSource(database.connection, repeated.issuedSession!.cookieValue, "browser");
      expect(tableCount(database, "external_identities")).toBe(1);
      const githubCookie = `${identity.cookieName}=${loggedIn.issuedSession!.cookieValue}`;
      const cliLogin = await identity.startCliAuthorization();
      expect(
        await identity.approveCliAuthorization(githubCookie, cliLogin.userCode)
      ).toMatchObject({ user: { username: "octocat" } });
      expect(await identity.exchangeCliAuthorization(cliLogin.deviceCode)).toMatchObject({
        status: "authorized",
        issuedSession: {
          view: {
            user: { id: loggedIn.issuedSession!.view.user.id },
            authenticationMethods: {
              password: false,
              externalIdentities: [{ provider: "github" }],
            },
          },
        },
      });
      await expect(identity.unlinkGitHub(githubCookie)).rejects.toThrowError(
        expect.objectContaining({ code: "CONFLICT" })
      );

      const discordLink = await identity.startDiscordOAuth({
        intent: "link",
        returnTo: "/",
        cookieHeader: githubCookie,
        origin: OAUTH_ORIGIN,
      });
      const discordState = new URL(
        discordLink.authorizationUrl
      ).searchParams.get("state");
      await identity.finishDiscordOAuth({
        code: "discord-link-code",
        state: discordState,
        providerError: undefined,
        oauthCookieHeader: `${identity.discordOAuthCookieName}=${discordLink.cookieValue}`,
        sessionCookieHeader: githubCookie,
        origin: OAUTH_ORIGIN,
      });
      expect(await identity.unlinkGitHub(githubCookie)).toMatchObject({
        authenticationMethods: {
          password: false,
          externalIdentities: [
            { provider: "discord", providerUsername: "octocat-discord" },
          ],
        },
      });
      await expect(identity.unlinkDiscord(githubCookie)).rejects.toThrowError(
        expect.objectContaining({ code: "CONFLICT" })
      );

      const passwordUser = await identity.registerWithPassword({
        username: "alice",
        displayName: "Alice",
        password: "correct horse battery staple",
      });
      const passwordCookie = `${identity.cookieName}=${passwordUser.cookieValue}`;
      githubUser = {
        subject: "202",
        username: "alicehub",
        displayName: "Alice Hub",
        avatarUrl: "https://avatars.example/alice.png",
      };
      const link = await identity.startGitHubOAuth({
        intent: "link",
        returnTo: "/",
        cookieHeader: passwordCookie,
        origin: OAUTH_ORIGIN,
      });
      const linkState = new URL(link.authorizationUrl).searchParams.get(
        "state"
      );
      await identity.finishGitHubOAuth({
        code: "link-code",
        state: linkState,
        providerError: undefined,
        oauthCookieHeader: `${identity.githubOAuthCookieName}=${link.cookieValue}`,
        sessionCookieHeader: passwordCookie,
        origin: OAUTH_ORIGIN,
      });
      expect(await identity.getSession(passwordCookie)).toMatchObject({
        authenticationMethods: {
          password: true,
          externalIdentities: [
            { provider: "github", providerUsername: "alicehub" },
          ],
        },
      });
      expect(await identity.unlinkGitHub(passwordCookie)).toMatchObject({
        authenticationMethods: {
          password: true,
          externalIdentities: [],
        },
      });
    } finally {
      database.close();
    }
  });

  it("logs in, links, and safely unlinks Google identities", async () => {
    const database = openWorkspaceDatabase(":memory:");
    let googleUser: Awaited<ReturnType<GoogleOAuthProvider["exchangeCode"]>> = {
      subject: "google-subject-1",
      username: "alice.gmail",
      displayName: "Alice Gmail",
      avatarUrl: "https://lh3.googleusercontent.com/alice.png",
    };
    const googleProvider: GoogleOAuthProvider = {
      callbackUrlFor: (origin) => `${origin}/api/auth/google/callback`,
      authorizationUrl: ({ state, codeChallenge }) =>
        `https://google.example/authorize?state=${state}&code_challenge=${codeChallenge}`,
      async exchangeCode() {
        return googleUser;
      },
    };
    const identity = createIdentityModule({
      repository: createSqliteRepositories(database).identity,
      sessionTtlMs: 60_000,
      googleOAuthProvider: googleProvider,
      oauthStateSecret: "test-oauth-state-secret",
      now: () => 1_000,
    });
    await identity.initialize();

    try {
      expect(await identity.getSession(undefined)).toMatchObject({
        authenticated: false,
        googleOAuthEnabled: true,
      });

      const login = await identity.startGoogleOAuth({
        intent: "login",
        returnTo: "/worktrees",
        cookieHeader: undefined,
        origin: OAUTH_ORIGIN,
      });
      const loginState = new URL(login.authorizationUrl).searchParams.get(
        "state"
      );
      const loggedIn = await identity.finishGoogleOAuth({
        code: "google-login-code",
        state: loginState,
        providerError: undefined,
        oauthCookieHeader: `${identity.googleOAuthCookieName}=${login.cookieValue}`,
        sessionCookieHeader: undefined,
        origin: OAUTH_ORIGIN,
      });
      expect(loggedIn.returnTo).toBe("/worktrees");
      expect(loggedIn.issuedSession?.view).toMatchObject({
        googleOAuthEnabled: true,
        user: { username: "alice.gmail", displayName: "Alice Gmail" },
        authenticationMethods: {
          password: false,
          externalIdentities: [
            { provider: "google", providerUsername: "alice.gmail" },
          ],
        },
      });
      const googleCookie = `${identity.cookieName}=${loggedIn.issuedSession!.cookieValue}`;
      await expect(identity.unlinkGoogle(googleCookie)).rejects.toThrowError(
        expect.objectContaining({ code: "CONFLICT" })
      );

      const passwordUser = await identity.registerWithPassword({
        username: "alice",
        displayName: "Alice",
        password: "correct horse battery staple",
      });
      const passwordCookie = `${identity.cookieName}=${passwordUser.cookieValue}`;
      googleUser = {
        subject: "google-subject-2",
        username: "alice.work",
        displayName: "Alice Work",
        avatarUrl: null,
      };
      const link = await identity.startGoogleOAuth({
        intent: "link",
        returnTo: "/",
        cookieHeader: passwordCookie,
        origin: OAUTH_ORIGIN,
      });
      const linkState = new URL(link.authorizationUrl).searchParams.get(
        "state"
      );
      await identity.finishGoogleOAuth({
        code: "google-link-code",
        state: linkState,
        providerError: undefined,
        oauthCookieHeader: `${identity.googleOAuthCookieName}=${link.cookieValue}`,
        sessionCookieHeader: passwordCookie,
        origin: OAUTH_ORIGIN,
      });
      expect(await identity.getSession(passwordCookie)).toMatchObject({
        authenticationMethods: {
          password: true,
          externalIdentities: [
            { provider: "google", providerUsername: "alice.work" },
          ],
        },
      });
      expect(await identity.unlinkGoogle(passwordCookie)).toMatchObject({
        authenticationMethods: {
          password: true,
          externalIdentities: [],
        },
      });
      await expect(identity.unlinkGoogle(undefined)).rejects.toThrowError(
        expect.objectContaining({ code: "UNAUTHENTICATED" })
      );
    } finally {
      database.close();
    }
  });

  it("completes a Discord ID-only User profile on later Discord OAuth login", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const discordUserId = "123456789012345678";
    const discordProvider: DiscordOAuthProvider = {
      callbackUrlFor: (origin) => `${origin}/api/auth/discord/callback`,
      authorizationUrl: ({ state, codeChallenge }) =>
        `https://discord.example/authorize?state=${state}&code_challenge=${codeChallenge}`,
      async exchangeCode() {
        return {
          subject: discordUserId,
          username: "alice.discord",
          displayName: "Alice on Discord",
          avatarUrl: "https://cdn.discordapp.com/alice.png",
        };
      },
    };
    const repositories = createSqliteRepositories(database);
    const identity = createIdentityModule({
      repository: repositories.identity,
      sessionTtlMs: 60_000,
      discordOAuthProvider: discordProvider,
      oauthStateSecret: "test-oauth-state-secret",
      now: () => 1_000,
    });
    await identity.initialize();

    try {
      const botLogin = await identity.loginWithDiscordBot({ discordUserId });
      expect(botLogin.view.user).toMatchObject({
        username: `discord-${discordUserId}`,
        displayName: `discord-${discordUserId}`,
        avatarUrl: null,
      });

      const login = await identity.startDiscordOAuth({
        intent: "login",
        returnTo: "/",
        cookieHeader: undefined,
        origin: OAUTH_ORIGIN,
      });
      const state = new URL(login.authorizationUrl).searchParams.get("state");
      const completed = await identity.finishDiscordOAuth({
        code: "discord-login-code",
        state,
        providerError: undefined,
        oauthCookieHeader: `${identity.discordOAuthCookieName}=${login.cookieValue}`,
        sessionCookieHeader: undefined,
        origin: OAUTH_ORIGIN,
      });

      expect(completed.issuedSession?.view).toMatchObject({
        user: {
          id: botLogin.view.user.id,
          username: "alice.discord",
          displayName: "Alice on Discord",
          avatarUrl: "https://cdn.discordapp.com/alice.png",
        },
        authenticationMethods: {
          externalIdentities: [
            { provider: "discord", providerUsername: "alice.discord" },
          ],
        },
      });
      expect(await repositories.spaces.listViews(botLogin.view.user.id, "mine")).toMatchObject([{ name: "Alice on Discord" }]);
      expect(tableCount(database, "users")).toBe(1);
      expect(tableCount(database, "spaces")).toBe(1);
      expect(tableCount(database, "external_identities")).toBe(1);
    } finally {
      database.close();
    }
  });

  it("reports the trial deployment flag in authenticated sessions", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const repository = createSqliteRepositories(database).identity;
    const regular = createIdentityModule({ repository, sessionTtlMs: 60_000 });
    await regular.initialize();
    const trial = createIdentityModule({
      repository,
      sessionTtlMs: 60_000,
      trialDeployment: true,
    });
    await trial.initialize();

    try {
      const issued = await regular.registerWithPassword({
        username: "grace",
        displayName: "Grace",
        password: "correct horse battery staple",
      });
      const cookie = `${regular.cookieName}=${issued.cookieValue}`;

      expect(issued.view.trialDeployment).toBe(false);
      expect(await trial.getSession(cookie)).toMatchObject({
        authenticated: true,
        trialDeployment: true,
      });
      expect(await trial.getSession(undefined)).not.toHaveProperty("trialDeployment");
    } finally {
      database.close();
    }
  });

  it("rejects password registration, login, and changes when password auth is disabled", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const repository = createSqliteRepositories(database).identity;
    const enabled = createIdentityModule({
      repository,
      sessionTtlMs: 60_000,
    });
    await enabled.initialize();

    try {
      const issued = await enabled.registerWithPassword({
        username: "erin",
        displayName: "Erin",
        password: "correct horse battery staple",
      });
      const cookie = `${enabled.cookieName}=${issued.cookieValue}`;
      const disabled = createIdentityModule({
        repository,
        sessionTtlMs: 60_000,
        passwordAuthEnabled: false,
      });
      await disabled.initialize();

      expect(await disabled.getSession(undefined)).toEqual({
        authenticated: false,
        githubOAuthEnabled: false,
        googleOAuthEnabled: false,
        discordOAuthEnabled: false,
        passwordAuthEnabled: false,
        emailAuthEnabled: false,
        guestAuthEnabled: true,
      });
      expect(await disabled.getSession(cookie)).toMatchObject({
        authenticated: true,
        passwordAuthEnabled: false,
        authenticationMethods: { password: true },
      });
      await expect(
        disabled.registerWithPassword({
          username: "frank",
          displayName: "Frank",
          password: "correct horse battery staple",
        })
      ).rejects.toMatchObject({
        code: "PASSWORD_AUTH_DISABLED",
        status: 403,
      });
      await expect(
        disabled.loginWithPassword({
          username: "erin",
          password: "correct horse battery staple",
        }, "browser")
      ).rejects.toMatchObject({
        code: "PASSWORD_AUTH_DISABLED",
        status: 403,
      });
      await expect(
        disabled.changePassword(cookie, {
          currentPassword: "correct horse battery staple",
          newPassword: "replacement secure password",
        })
      ).rejects.toMatchObject({
        code: "PASSWORD_AUTH_DISABLED",
        status: 403,
      });
    } finally {
      database.close();
    }
  });

  it("keeps GitHub linked when password no longer counts as a sign-in method", async () => {
    const database = openWorkspaceDatabase(":memory:");
    const repository = createSqliteRepositories(database).identity;
    const provider: GitHubOAuthProvider = {
      callbackUrlFor: (origin) => `${origin}/api/auth/github/callback`,
      authorizationUrl: ({ state, codeChallenge }) =>
        `https://github.example/authorize?state=${state}&code_challenge=${codeChallenge}`,
      async exchangeCode() {
        return {
          subject: "202",
          username: "erin-gh",
          displayName: "Erin",
          avatarUrl: null,
        };
      },
    };
    const enabled = createIdentityModule({
      repository,
      sessionTtlMs: 60_000,
      githubOAuthProvider: provider,
      oauthStateSecret: "test-oauth-state-secret",
      now: () => 1_000,
    });
    await enabled.initialize();

    try {
      const issued = await enabled.registerWithPassword({
        username: "erin",
        displayName: "Erin",
        password: "correct horse battery staple",
      });
      const cookie = `${enabled.cookieName}=${issued.cookieValue}`;
      const link = await enabled.startGitHubOAuth({
        intent: "link",
        returnTo: "/",
        cookieHeader: cookie,
        origin: OAUTH_ORIGIN,
      });
      const state = new URL(link.authorizationUrl).searchParams.get("state");
      await enabled.finishGitHubOAuth({
        code: "link-code",
        state,
        providerError: undefined,
        oauthCookieHeader: `${enabled.githubOAuthCookieName}=${link.cookieValue}`,
        sessionCookieHeader: cookie,
        origin: OAUTH_ORIGIN,
      });

      await expect(async () => enabled.unlinkGitHub(cookie)).not.toThrow();

      const relink = await enabled.startGitHubOAuth({
        intent: "link",
        returnTo: "/",
        cookieHeader: cookie,
        origin: OAUTH_ORIGIN,
      });
      const relinkState = new URL(relink.authorizationUrl).searchParams.get(
        "state"
      );
      await enabled.finishGitHubOAuth({
        code: "relink-code",
        state: relinkState,
        providerError: undefined,
        oauthCookieHeader: `${enabled.githubOAuthCookieName}=${relink.cookieValue}`,
        sessionCookieHeader: cookie,
        origin: OAUTH_ORIGIN,
      });

      const disabled = createIdentityModule({
        repository,
        sessionTtlMs: 60_000,
        githubOAuthProvider: provider,
        oauthStateSecret: "test-oauth-state-secret",
        passwordAuthEnabled: false,
        now: () => 2_000,
      });
      await disabled.initialize();
      await expect(disabled.unlinkGitHub(cookie)).rejects.toThrowError(
        expect.objectContaining({ code: "CONFLICT", status: 409 })
      );
      expect(await disabled.getSession(cookie)).toMatchObject({
        authenticationMethods: {
          password: true,
          externalIdentities: [
            { provider: "github", providerUsername: "erin-gh" },
          ],
        },
      });
    } finally {
      database.close();
    }
  });
});

function tableCount(
  database: ReturnType<typeof openWorkspaceDatabase>,
  table:
    | "users"
    | "password_credentials"
    | "external_identities"
    | "spaces"
    | "login_sessions"
): number {
  const row = database.connection
    .prepare(`SELECT COUNT(*) AS count FROM ${table}`)
    .get() as { readonly count: number };
  return row.count;
}
