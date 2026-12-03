import type { UnitRuntimeExecutionMode } from "../../server/src/integrations/univer/unit-store.js";

/**
 * Default Unit runtime mode for test fixtures to avoid per-test SDK worker-pool
 * cold boots. Production defaults to `"worker"`, covered explicitly by
 * `unit-runtime-worker.test.ts` and `concurrent-writes.test.ts`.
 */
export const TEST_UNIT_RUNTIME_EXECUTION_MODE: UnitRuntimeExecutionMode = "in-process";
