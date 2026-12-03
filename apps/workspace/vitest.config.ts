import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

const configuredMaxWorkers = Number(process.env.VITEST_MAX_WORKERS);
const maxWorkers =
  Number.isInteger(configuredMaxWorkers) && configuredMaxWorkers > 0
    ? configuredMaxWorkers
    : Math.max(1, Math.min(4, availableParallelism()));

export default defineConfig({
  test: {
    environment: "node",
    // Cap default fork concurrency so 4-vCPU CI runners stay saturated while keeping
    // memory usage and PostgreSQL connection counts bounded on high-core machines.
    maxWorkers,
    // Child processes, not worker threads: the exchange-node PDF binding (1.1.0, Linux) crashes
    // the process with SIGSEGV when a worker thread that loaded it ends, and the Exchange module
    // loads it for every conversion. The server itself loads it on the main thread.
    pool: "forks",
    include: [
      "web/src/**/*.test.ts",
      "server/src/**/*.test.ts",
      "test/**/*.test.ts",
    ],
  },
});
