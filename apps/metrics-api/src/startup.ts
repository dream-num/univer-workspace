import type { Logger } from "pino";
import type { MetricsStore } from "./store.js";

// Startup waits about five seconds for the database: five attempts, one second apart.
const MAX_CONNECTION_ATTEMPTS = 5;
const CONNECTION_RETRY_DELAY_MS = 1000;

export interface ConnectionRetryOptions {
  readonly maxAttempts?: number;
  readonly retryDelayMs?: number;
  readonly sleep?: (delayMs: number) => Promise<void>;
}

/**
 * Probes the database during startup, retrying transient connection failures.
 * Any other startup failure, and the final failure, still fail startup as before.
 */
export async function checkMetricsStoreConnection(
  store: Pick<MetricsStore, "check">,
  logger: Logger,
  options: ConnectionRetryOptions = {},
): Promise<void> {
  const maxAttempts = options.maxAttempts ?? MAX_CONNECTION_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? CONNECTION_RETRY_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await store.check();
      if (attempt > 1) {
        logger.info({ attempt }, "Database connection established after retries");
      }
      return;
    } catch (error) {
      if (attempt >= maxAttempts) {
        logger.error(
          { err: error, attempts: attempt },
          "Database connection failed after retries; aborting startup",
        );
        throw error;
      }
      logger.warn(
        { err: error, attempt, maxAttempts, retryDelayMs },
        "Database connection failed; retrying",
      );
      await sleep(retryDelayMs);
    }
  }
}

function defaultSleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}
