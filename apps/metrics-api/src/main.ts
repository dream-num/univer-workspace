import { createServer } from "node:http";
import { pino } from "pino";
import { createMetricsApplication } from "./app.js";
import { loadConfig } from "./config.js";
import { checkMetricsStoreConnection } from "./startup.js";
import { openMetricsStore } from "./store.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = pino({ level: config.logLevel });
  const store = await openMetricsStore(config.database, {
    onConnectionError: (error) => {
      logger.error({ err: error }, "PostgreSQL connection error");
    },
  });
  try {
    await checkMetricsStoreConnection(store, logger);
    const app = createMetricsApplication({
      store,
      logger,
      ...(config.metricsApiToken === undefined ? {} : { token: config.metricsApiToken }),
    });
    const server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        server.off("error", reject);
        resolve();
      });
    });
    logger.info(
      {
        host: config.host,
        port: config.port,
        databaseProvider: config.database.provider,
      },
      "Univer Workspace Metrics API is running",
    );
    await new Promise<void>((resolve) => {
      const stop = () => {
        server.close(() => resolve());
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
  } finally {
    await store.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : "Metrics API startup failed"}\n`,
  );
  process.exitCode = 1;
});
