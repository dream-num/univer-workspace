import { dirname, join, resolve } from "node:path";

export type MetricsDatabaseConfig =
  | {
      readonly provider: "sqlite";
      readonly filename: string;
      readonly collaborationFilename: string;
    }
  | { readonly provider: "postgres"; readonly connectionString: string };

export interface MetricsConfig {
  readonly host: string;
  readonly port: number;
  readonly logLevel: string;
  readonly metricsApiToken?: string;
  readonly database: MetricsDatabaseConfig;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): MetricsConfig {
  const token = optionalSecret(environment.METRICS_API_TOKEN, "METRICS_API_TOKEN");
  return {
    host: environment.HOST ?? "127.0.0.1",
    port: port(environment.PORT),
    logLevel: environment.LOG_LEVEL?.trim() || "info",
    ...(token ? { metricsApiToken: token } : {}),
    database: databaseConfig(environment),
  };
}

function databaseConfig(environment: NodeJS.ProcessEnv): MetricsDatabaseConfig {
  const provider = environment.DATABASE_PROVIDER ?? "sqlite";
  if (provider === "sqlite") {
    const filename = resolve(environment.DATABASE_FILE ?? ".data/univer-workspace.sqlite");
    return {
      provider,
      filename,
      collaborationFilename: resolve(
        environment.COLLABORATION_DATABASE_FILE ??
          join(dirname(filename), "univer-collaboration.sqlite"),
      ),
    };
  }
  if (provider !== "postgres") {
    throw new Error("DATABASE_PROVIDER must be sqlite or postgres");
  }
  const connectionString = environment.DATABASE_URL?.trim();
  if (!connectionString || !/^postgres(?:ql)?:\/\//iu.test(connectionString)) {
    throw new Error(
      "DATABASE_URL must be a PostgreSQL connection URL when DATABASE_PROVIDER=postgres",
    );
  }
  return { provider, connectionString };
}

function port(value: string | undefined): number {
  if (value === undefined) return 3030;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }
  return parsed;
}

function optionalSecret(value: string | undefined, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (value.length < 32) {
    throw new Error(`${name} must contain at least 32 characters`);
  }
  if (!/^[a-zA-Z0-9._~+/-]+=*$/u.test(value)) {
    throw new Error(`${name} must be a valid Bearer token without whitespace`);
  }
  return value;
}
