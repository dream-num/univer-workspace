import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, expect, it } from "vitest";

import { createUniverLicenseRouter } from "./univer-license.router.js";

let server: Server;
let origin: string;

beforeAll(async () => {
  const app = express();
  app.use(
    "/api",
    createUniverLicenseRouter({
      license: {
        current: () => ({
          license: "browser-license",
          licenseKey: "server-only-key",
        }),
      },
    })
  );
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
});

it("serves only the browser License with no-store caching", async () => {
  const response = await fetch(`${origin}/api/univer-license`);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = (await response.json()) as Record<string, unknown>;
  expect(body).toEqual({ license: "browser-license" });
  expect(JSON.stringify(body)).not.toContain("server-only-key");
});
