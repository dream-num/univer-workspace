import type { Logger } from "pino";
import { describe, expect, it, vi } from "vitest";
import { checkMetricsStoreConnection } from "../src/startup.js";

function createLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe("checkMetricsStoreConnection", () => {
  it("retries a failing connection until it succeeds", async () => {
    const failures = [new Error("connection refused"), new Error("still unavailable")];
    let attempts = 0;
    const store = {
      check: vi.fn(async () => {
        const failure = failures[attempts];
        attempts += 1;
        if (failure !== undefined) throw failure;
      }),
    };
    const sleep = vi.fn(async () => {});
    const logger = createLogger();

    await checkMetricsStoreConnection(store, logger as unknown as Logger, { sleep });

    expect(store.check).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenNthCalledWith(1, 1000);
    expect(sleep).toHaveBeenNthCalledWith(2, 1000);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it("gives up after five attempts and rethrows the last error", async () => {
    const failure = new Error("connection refused");
    const store = {
      check: vi.fn(async () => {
        throw failure;
      }),
    };
    const sleep = vi.fn(async () => {});
    const logger = createLogger();

    await expect(
      checkMetricsStoreConnection(store, logger as unknown as Logger, { sleep }),
    ).rejects.toBe(failure);

    expect(store.check).toHaveBeenCalledTimes(5);
    expect(sleep).toHaveBeenCalledTimes(4);
    expect(logger.warn).toHaveBeenCalledTimes(4);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]?.[0]).toMatchObject({ err: failure, attempts: 5 });
  });

  it("does not delay an immediate successful connection", async () => {
    const store = { check: vi.fn(async () => {}) };
    const sleep = vi.fn(async () => {});
    const logger = createLogger();

    await checkMetricsStoreConnection(store, logger as unknown as Logger, { sleep });

    expect(store.check).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});
