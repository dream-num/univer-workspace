import type {
  ActivationEvent,
  ActivationUser,
  DailyCount,
  MetricKey,
  TimeRange,
} from "./metrics.js";
import type { MetricsDatabaseConfig } from "./config.js";
import { openPostgresMetricsStore } from "./postgres-store.js";
import { openSqliteMetricsStore } from "./sqlite-store.js";

export interface MetricsStore {
  dailyCounts(metric: MetricKey, range: TimeRange): Promise<readonly DailyCount[]>;
  newUsers(range: TimeRange): Promise<readonly ActivationUser[]>;
  activationEvents(range: TimeRange): Promise<readonly ActivationEvent[]>;
  check(): Promise<void>;
  close(): Promise<void>;
}

export interface OpenMetricsStoreOptions {
  readonly onConnectionError?: (error: unknown) => void;
}

export async function openMetricsStore(
  config: MetricsDatabaseConfig,
  options: OpenMetricsStoreOptions = {},
): Promise<MetricsStore> {
  if (config.provider === "sqlite") {
    return openSqliteMetricsStore(config.filename, config.collaborationFilename);
  }
  return openPostgresMetricsStore(config.connectionString, options);
}
