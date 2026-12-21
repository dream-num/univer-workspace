import { parseCimdExemptNetworks } from "./modules/identity/client-metadata-document.js";
import { resolve } from "node:path";
import type { S3BlobStoreOptions } from "./integrations/blob/s3-blob-store.js";
import type { EmailConfig } from "./integrations/email/index.js";
import type { OAuthClientConfig } from "./modules/identity/oauth-clients.js";
import { parseMcpResourceUrls, type McpOAuthConfig } from "./modules/identity/mcp-oauth.js";
import {
  resolveUniverLicense,
  type UniverLicenseCredentials,
} from "./integrations/univer/univer-license.js";
import type { UniverDerivativeLicenseConfig } from "./integrations/univer/univer-license-provider.js";

export type WorkspaceDatabaseConfig =
  | { readonly provider: "sqlite"; readonly filename: string; readonly collaborationFilename: string }
  | { readonly provider: "postgres"; readonly connectionString: string };

export interface WorkspaceConfig {
  readonly host: string;
  readonly port: number;
  readonly publicOrigin?: string | null;
  readonly metricsToken?: string;
  readonly database: WorkspaceDatabaseConfig;
  readonly blobDirectory?: string;
  readonly s3BlobStore?: S3BlobStoreOptions;
  readonly maxBlobBytes?: number;
  readonly secureCookies: boolean;
  readonly sessionTtlMs: number;
  readonly passwordAuthEnabled: boolean;
  /** Configured Email sign-in delivery; null disables Email sign-in. */
  readonly emailAuth: EmailConfig | null;
  readonly trialDeployment?: boolean;
  /** Agent creations allowed per source IP per hour; 0 disables creation. Defaults to 5. */
  readonly agentCreateLimitPerHour?: number;
  /** Express `trust proxy`. Unset, the source IP is the TCP peer, so clients behind one proxy share a rate limit. */
  readonly trustProxy?: boolean | number | string;
  readonly discordBotApiKey?: string;
  readonly githubToken?: string;
  readonly githubOAuth?: {
    readonly clientId: string;
    readonly clientSecret: string;
    readonly callbackUrls: readonly string[];
    readonly allowedOrganizations: readonly string[];
  } | null;
  readonly googleOAuth?: {
    readonly clientId: string;
    readonly clientSecret: string;
    readonly callbackUrls: readonly string[];
  } | null;
  readonly discordOAuth?: {
    readonly clientId: string;
    readonly clientSecret: string;
    readonly callbackUrls: readonly string[];
  } | null;
  readonly oauthClients: OAuthClientConfig | null;
  /** MCP OAuth for dynamically registered clients; null (the default) disables it. */
  readonly mcpOAuth?: McpOAuthConfig | null;
  /** Defaults to the bundled development license. */
  readonly univerLicense?: UniverLicenseCredentials;
  /** Automatic derivative License enrollment; null when disabled or overridden. */
  readonly univerDerivativeLicense?: UniverDerivativeLicenseConfig | null;
}

export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env
): WorkspaceConfig {
  const githubOAuth = githubConfig(environment);
  const googleOAuth = googleConfig(environment);
  const discordOAuth = discordConfig(environment);
  const passwordAuthEnabled = boolean(
    environment.PASSWORD_AUTH_ENABLED,
    true,
    "PASSWORD_AUTH_ENABLED"
  );
  const emailAuth = emailConfig(environment);
  if (
    !passwordAuthEnabled &&
    !emailAuth &&
    !githubOAuth &&
    !googleOAuth &&
    !discordOAuth
  ) {
    throw new Error(
      "PASSWORD_AUTH_ENABLED=false requires Email, GitHub, Google, or Discord sign-in so the deployment still has a browser sign-in method"
    );
  }
  const oauthClientsConfig = oauthClientConfig(environment);
  const discordBotApiKey = optionalSecret(
    environment.DISCORD_BOT_API_KEY,
    "DISCORD_BOT_API_KEY"
  );
  const metricsToken = optionalSecret(environment.METRICS_TOKEN, "METRICS_TOKEN");
  const publicOrigin = configuredPublicOrigin(environment.PUBLIC_ORIGIN);
  if (metricsToken && !/^[a-zA-Z0-9._~+/-]+=*$/.test(metricsToken)) {
    throw new Error("METRICS_TOKEN must be a valid Bearer token without whitespace");
  }
  const database = databaseConfig(environment);
  const storage = blobStoreConfig(environment);
  if (database.provider === "postgres" && !storage.s3BlobStore) {
    throw new Error("DATABASE_PROVIDER=postgres requires BLOB_STORE=s3 for collaboration Sheet blocks");
  }
  const univerLicense = resolveUniverLicense(environment);
  return {
    host: environment.HOST ?? "127.0.0.1",
    port: integer(environment.PORT, 3020, "PORT"),
    publicOrigin,
    database,
    ...storage,
    maxBlobBytes: integer(
      environment.MAX_BLOB_BYTES,
      512 * 1024 * 1024,
      "MAX_BLOB_BYTES"
    ),
    secureCookies: boolean(
      environment.SECURE_COOKIES,
      environment.NODE_ENV === "production",
      "SECURE_COOKIES"
    ),
    sessionTtlMs: integer(
      environment.SESSION_TTL_MS,
      7 * 24 * 60 * 60 * 1000,
      "SESSION_TTL_MS"
    ),
    passwordAuthEnabled,
    emailAuth,
    trialDeployment: boolean(
      environment.TRIAL_DEPLOYMENT,
      false,
      "TRIAL_DEPLOYMENT"
    ),
    agentCreateLimitPerHour: agentCreateLimit(environment.AGENT_CREATE_LIMIT_PER_HOUR),
    ...(environment.TRUST_PROXY ? { trustProxy: trustProxy(environment.TRUST_PROXY) } : {}),
    ...(discordBotApiKey ? { discordBotApiKey } : {}),
    ...(metricsToken ? { metricsToken } : {}),
    ...(environment.GITHUB_TOKEN?.trim() ? { githubToken: environment.GITHUB_TOKEN.trim() } : {}),
    githubOAuth,
    googleOAuth,
    discordOAuth,
    oauthClients: oauthClientsConfig,
    mcpOAuth: mcpOAuthConfig(environment, publicOrigin),
    univerLicense,
    univerDerivativeLicense: univerLicenseConfigured(environment)
      ? null
      : derivativeLicenseConfig(environment),
  };
}

function univerLicenseConfigured(environment: NodeJS.ProcessEnv): boolean {
  return Boolean(
    environment.UNIVER_LICENSE?.trim() || environment.UNIVER_LICENSE_KEY?.trim()
  );
}

function derivativeLicenseConfig(
  environment: NodeJS.ProcessEnv
): UniverDerivativeLicenseConfig | null {
  if (
    !boolean(
      environment.UNIVER_DERIVATIVE_LICENSE_ENABLED,
      true,
      "UNIVER_DERIVATIVE_LICENSE_ENABLED"
    )
  ) {
    return null;
  }
  const rawBaseUrl =
    environment.UNIVER_DERIVATIVE_LICENSE_URL?.trim() || "https://univer.ai";
  if (!URL.canParse(rawBaseUrl)) {
    throw new Error("UNIVER_DERIVATIVE_LICENSE_URL must be an HTTP(S) URL");
  }
  const baseUrl = new URL(rawBaseUrl);
  if (
    !["http:", "https:"].includes(baseUrl.protocol) ||
    baseUrl.username ||
    baseUrl.password ||
    baseUrl.search ||
    baseUrl.hash
  ) {
    throw new Error(
      "UNIVER_DERIVATIVE_LICENSE_URL must be an HTTP(S) URL without credentials, query, or fragment"
    );
  }
  const manifestFile = environment.UNIVER_DERIVATIVE_MANIFEST_FILE?.trim();
  const stateFile =
    environment.UNIVER_DERIVATIVE_LICENSE_STATE_FILE?.trim() ||
    ".data/univer-license-install.json";
  const featureId = environment.UNIVER_DERIVATIVE_FEATURE_ID?.trim();
  return {
    baseUrl: baseUrl.toString().replace(/\/+$/u, ""),
    ...(manifestFile ? { manifestFile: resolve(manifestFile) } : {}),
    stateFile: resolve(stateFile),
    ...(featureId ? { featureId } : {}),
  };
}

function blobStoreConfig(environment: NodeJS.ProcessEnv) {
  const backend = environment.BLOB_STORE ?? "local";
  if (backend === "local") {
    return { blobDirectory: resolve(environment.BLOB_DIRECTORY ?? ".data/univer-workspace-blobs") };
  }
  if (backend !== "s3") throw new Error("BLOB_STORE must be local or s3");

  const bucket = environment.BLOB_S3_BUCKET?.trim();
  if (!bucket) throw new Error("BLOB_STORE=s3 requires BLOB_S3_BUCKET");
  const region = environment.BLOB_S3_REGION?.trim();
  const endpoint = environment.BLOB_S3_ENDPOINT?.trim();
  if (endpoint) {
    const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
    if (
      !url || !["http:", "https:"].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash
    ) {
      throw new Error("BLOB_S3_ENDPOINT must be an HTTP(S) URL without credentials, query, or fragment");
    }
  }
  const prefix = (environment.BLOB_S3_PREFIX ?? "").replace(/^\/+|\/+$/gu, "");
  if (prefix.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new Error("BLOB_S3_PREFIX must not contain . or .. path segments");
  }
  return {
    s3BlobStore: {
      bucket,
      ...(region ? { region } : {}),
      ...(endpoint ? { endpoint } : {}),
      forcePathStyle: boolean(
        environment.BLOB_S3_FORCE_PATH_STYLE || undefined,
        false,
        "BLOB_S3_FORCE_PATH_STYLE"
      ),
      prefix,
    },
  };
}

function agentCreateLimit(value: string | undefined): number {
  if (value === undefined) return 5;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("AGENT_CREATE_LIMIT_PER_HOUR must be a non-negative integer");
  }
  return parsed;
}

/** true or false, a proxy hop count, or the comma-separated proxy addresses and subnets Express accepts. */
function trustProxy(value: string): boolean | number | string {
  if (value === "true") return true;
  if (value === "false") return false;
  return /^\d+$/u.test(value) ? Number(value) : value;
}

function optionalSecret(
  value: string | undefined,
  name: string
): string | undefined {
  if (value === undefined) return undefined;
  if (value.length < 32) {
    throw new Error(`${name} must contain at least 32 characters`);
  }
  return value;
}

function oauthClientConfig(
  environment: NodeJS.ProcessEnv
): {
  readonly clients: readonly {
    readonly clientId: string;
    readonly clientType?: "confidential" | "public";
    readonly clientSecret?: string;
    readonly requiresConsent?: boolean;
    readonly tokenExchange?: boolean;
    readonly redirectUris: readonly string[];
    readonly scopes: readonly string[];
  }[];
} | null {
  const raw = environment.OAUTH_CLIENTS_JSON;
  if (raw === undefined || raw === "") return null;
  const parsed: unknown = JSON.parse(raw);
  if (parsed === null || typeof parsed !== "object" || !Array.isArray((parsed as { clients?: unknown }).clients)) {
    throw new Error("OAUTH_CLIENTS_JSON must be an object with a clients array");
  }
  const clients = (parsed as { readonly clients: readonly unknown[] }).clients;
  return {
    clients: clients.map((value) => {
      const rawClient = value as Record<string, unknown>;
      const clientId = requireString(rawClient.clientId, "clientId");
      const clientType = rawClient.clientType === "public" ? "public" : "confidential";
      const clientSecret = clientType === "confidential"
        ? requireString(rawClient.clientSecret, "clientSecret")
        : undefined;
      const tokenExchange = rawClient.tokenExchange === true;
      if (tokenExchange && clientType !== "confidential") {
        throw new Error("OAUTH_CLIENTS_JSON tokenExchange requires a confidential client");
      }
      const redirectUris = convertStringArray(rawClient.redirectUris, "redirectUris");
      if (redirectUris.length === 0) {
        throw new Error("OAUTH_CLIENTS_JSON client redirectUris must be a non-empty array");
      }
      const scopes = convertStringArray(rawClient.scopes, "scopes");
      if (scopes.length === 0) {
        throw new Error("OAUTH_CLIENTS_JSON client scopes must be a non-empty array");
      }
      return {
        clientId,
        clientType,
        requiresConsent: rawClient.requiresConsent === true,
        ...(tokenExchange ? { tokenExchange } : {}),
        ...(clientSecret === undefined ? {} : { clientSecret }),
        redirectUris,
        scopes,
      };
    }),
  };
}

function configuredPublicOrigin(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== value.replace(/\/$/u, "")) {
    throw new Error("PUBLIC_ORIGIN must be an http or https origin without a path, for example https://space.example.com");
  }
  return url.origin;
}

function mcpOAuthConfig(environment: NodeJS.ProcessEnv, publicOrigin: string | null): McpOAuthConfig | null {
  const raw = environment.MCP_RESOURCE_URLS;
  if (raw === undefined || raw.trim() === "") return null;
  const resources = parseMcpResourceUrls(raw);
  if (publicOrigin === null) {
    throw new Error("MCP_RESOURCE_URLS requires PUBLIC_ORIGIN, the Workspace origin MCP clients reach");
  }
  return {
    issuer: publicOrigin,
    resources,
    maxRegisteredClients: integer(environment.MCP_MAX_REGISTERED_CLIENTS, 10_000, "MCP_MAX_REGISTERED_CLIENTS"),
    cimdEnabled: environment.MCP_CIMD_ENABLED !== "0",
    cimdExemptNetworks: parseCimdExemptNetworks(environment.MCP_CIMD_EXEMPT_NETWORKS),
  };
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value === "") {
    throw new Error(`OAUTH_CLIENTS_JSON ${name} must be a non-empty string`);
  }
  return value;
}

function convertStringArray(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) return [];
  for (const item of value) requireString(item, name);
  return value.map((item) => item as string);
}

function googleConfig(
  environment: NodeJS.ProcessEnv
): {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly callbackUrls: readonly string[];
} | null {
  const values = [
    environment.GOOGLE_CLIENT_ID,
    environment.GOOGLE_CLIENT_SECRET,
    environment.GOOGLE_CALLBACK_URL,
  ];
  if (values.every((value) => value === undefined)) return null;
  if (values.some((value) => !value)) {
    throw new Error(
      "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_CALLBACK_URL must be configured together"
    );
  }
  return {
    clientId: values[0]!,
    clientSecret: values[1]!,
    callbackUrls: oauthCallbackUrls(
      values[2]!,
      "GOOGLE_CALLBACK_URL",
      "/api/auth/google/callback"
    ),
  };
}

function discordConfig(
  environment: NodeJS.ProcessEnv
): {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly callbackUrls: readonly string[];
} | null {
  const values = [
    environment.DISCORD_CLIENT_ID,
    environment.DISCORD_CLIENT_SECRET,
    environment.DISCORD_CALLBACK_URL,
  ];
  if (values.every((value) => value === undefined)) return null;
  if (values.some((value) => !value)) {
    throw new Error(
      "DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, and DISCORD_CALLBACK_URL must be configured together"
    );
  }
  return {
    clientId: values[0]!,
    clientSecret: values[1]!,
    callbackUrls: oauthCallbackUrls(
      values[2]!,
      "DISCORD_CALLBACK_URL",
      "/api/auth/discord/callback"
    ),
  };
}

function githubConfig(
  environment: NodeJS.ProcessEnv
): {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly callbackUrls: readonly string[];
  readonly allowedOrganizations: readonly string[];
} | null {
  const allowedOrganizations = githubAllowedOrganizations(
    environment.GITHUB_ALLOWED_ORGANIZATIONS
  );
  const values = [
    environment.GITHUB_CLIENT_ID,
    environment.GITHUB_CLIENT_SECRET,
    environment.GITHUB_CALLBACK_URL,
  ];
  if (
    values.every((value) => value === undefined) &&
    allowedOrganizations.length === 0
  ) {
    return null;
  }
  if (values.some((value) => !value)) {
    throw new Error(
      "GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_CALLBACK_URL must be configured together"
    );
  }
  return {
    clientId: values[0]!,
    clientSecret: values[1]!,
    callbackUrls: oauthCallbackUrls(
      values[2]!,
      "GITHUB_CALLBACK_URL",
      "/api/auth/github/callback"
    ),
    allowedOrganizations,
  };
}

/**
 * Comma-separated callback URLs registered at one provider. One deployment can serve several
 * origins, so each origin selects its own exact callback URL. Hosts must be distinct because a
 * request Host can select only one callback URL, and the configured URL determines its scheme.
 */
function oauthCallbackUrls(
  value: string,
  environmentName: string,
  callbackPath: string
): string[] {
  const urls: string[] = [];
  const hosts = new Set<string>();
  for (const item of value.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "")) {
    const invalid = new Error(
      `${environmentName} must be a comma-separated list of http or https callback URLs with the path ${callbackPath}, without credentials, query, or fragment`
    );
    if (!URL.canParse(item)) throw invalid;
    const url = new URL(item);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== callbackPath
    ) {
      throw invalid;
    }
    if (hosts.has(url.host)) {
      throw new Error(`${environmentName} must use a distinct host for each callback URL`);
    }
    hosts.add(url.host);
    urls.push(url.toString());
  }
  if (urls.length === 0) {
    throw new Error(`${environmentName} must list at least one callback URL`);
  }
  return urls;
}

function githubAllowedOrganizations(value: string | undefined): string[] {
  if (value === undefined || value.trim() === "") return [];
  const organizations = value
    .split(",")
    .map((organization) => organization.trim());
  if (organizations.some((organization) => !isGitHubLogin(organization))) {
    throw new Error(
      "GITHUB_ALLOWED_ORGANIZATIONS must be a comma-separated list of valid GitHub organization names"
    );
  }
  return [
    ...new Map(
      organizations.map((organization) => [
        organization.toLowerCase(),
        organization,
      ])
    ).values(),
  ];
}

function isGitHubLogin(value: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(value);
}

function emailConfig(environment: NodeJS.ProcessEnv): EmailConfig | null {
  const providerValue = environment.EMAIL_PROVIDER;
  let provider: "smtp" | "console" | undefined;
  if (providerValue !== undefined) {
    if (providerValue !== "smtp" && providerValue !== "console") {
      throw new Error('EMAIL_PROVIDER must be "smtp" or "console"');
    }
    provider = providerValue;
  }
  const smtpHost = environment.EMAIL_SMTP_HOST?.trim() || undefined;
  const hasSmtpSettings =
    smtpHost !== undefined ||
    environment.EMAIL_SMTP_PORT !== undefined ||
    environment.EMAIL_SMTP_SECURE !== undefined ||
    environment.EMAIL_SMTP_USER !== undefined ||
    environment.EMAIL_SMTP_PASSWORD !== undefined;
  const configured =
    provider !== undefined ||
    hasSmtpSettings ||
    environment.EMAIL_FROM !== undefined ||
    environment.EMAIL_FROM_NAME !== undefined;
  const enabled = boolean(
    environment.EMAIL_AUTH_ENABLED,
    configured,
    "EMAIL_AUTH_ENABLED"
  );
  if (!enabled) return null;

  const resolvedProvider =
    provider ?? (hasSmtpSettings ? "smtp" : "console");
  const fromAddress = (environment.EMAIL_FROM ?? "no-reply@localhost").trim();
  if (!/^[^\s<>@]+@[^\s<>@]+$/u.test(fromAddress)) {
    throw new Error("EMAIL_FROM must be an email address");
  }
  const fromName = environment.EMAIL_FROM_NAME?.trim();
  const from =
    fromName === undefined
      ? { address: fromAddress }
      : { address: fromAddress, name: fromName };

  if (resolvedProvider === "console") {
    return { provider: "console", from };
  }
  if (smtpHost === undefined) {
    throw new Error("EMAIL_PROVIDER=smtp requires EMAIL_SMTP_HOST");
  }
  const port = integer(environment.EMAIL_SMTP_PORT, 587, "EMAIL_SMTP_PORT");
  const secure = boolean(
    environment.EMAIL_SMTP_SECURE,
    port === 465,
    "EMAIL_SMTP_SECURE"
  );
  const username = environment.EMAIL_SMTP_USER;
  const password = environment.EMAIL_SMTP_PASSWORD;
  if ((username === undefined) !== (password === undefined)) {
    throw new Error(
      "EMAIL_SMTP_USER and EMAIL_SMTP_PASSWORD must be configured together"
    );
  }
  return {
    provider: "smtp",
    from,
    smtp: {
      host: smtpHost,
      port,
      secure,
      ...(username === undefined
        ? {}
        : { username, password: password ?? "" }),
    },
  };
}

function boolean(
  value: string | undefined,
  fallback: boolean,
  name: string
): boolean {
  if (value === undefined) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${name} must be true or false`);
}

function integer(
  value: string | undefined,
  fallback: number,
  name: string
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}


function databaseConfig(environment: NodeJS.ProcessEnv): WorkspaceDatabaseConfig {
  if (environment.PRODUCT_DATABASE_PROVIDER !== undefined) {
    throw new Error("Remove PRODUCT_DATABASE_PROVIDER and set DATABASE_PROVIDER for both product and collaboration data.");
  }
  const provider = environment.DATABASE_PROVIDER ?? "sqlite";
  if (provider === "sqlite") {
    return {
      provider,
      filename: resolve(environment.DATABASE_FILE ?? ".data/univer-workspace.sqlite"),
      collaborationFilename: resolve(environment.COLLABORATION_DATABASE_FILE ?? ".data/univer-collaboration.sqlite"),
    };
  }
  if (provider !== "postgres") throw new Error("DATABASE_PROVIDER must be sqlite or postgres");
  const connectionString = environment.DATABASE_URL?.trim();
  if (!connectionString || !/^postgres(?:ql)?:\/\//i.test(connectionString)) {
    throw new Error("DATABASE_URL must be a PostgreSQL connection URL when DATABASE_PROVIDER=postgres");
  }
  return { provider, connectionString };
}
