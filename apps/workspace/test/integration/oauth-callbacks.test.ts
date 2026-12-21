import { createServer, request as httpRequest, type Server } from "node:http";
import { afterEach, expect, it } from "vitest";
import {
  createSqliteTestApplication,
  type SqliteTestApplication,
} from "../support/sqlite/test-application.js";

const applications: SqliteTestApplication[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  await Promise.all(applications.splice(0).map((application) => application.close()));
});

it("selects the OAuth callback URL from the request Host", async () => {
  const callbacks = [
    "https://one.example.test/api/auth/github/callback",
    "https://two.example.test/api/auth/github/callback",
  ];
  const application = await createSqliteTestApplication({
    host: "127.0.0.1",
    port: 0,
    database: { provider: "sqlite", filename: ":memory:", collaborationFilename: ":memory:" },
    secureCookies: false,
    sessionTtlMs: 60_000,
    trustProxy: 1,
    githubOAuth: {
      clientId: "client-id",
      clientSecret: "client-secret",
      callbackUrls: callbacks,
      allowedOrganizations: [],
    },
  });
  applications.push(application);
  const server = createServer(application.app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP listener");

  const started = await login(address.port, "two.example.test");
  expect(started.status).toBe(302);
  expect(started.setCookie).toContain("workspace_github_oauth=");
  expect(new URL(started.location!).searchParams.get("redirect_uri")).toBe(callbacks[1]);

  const unknown = await login(address.port, "three.example.test");
  expect(unknown.status).toBe(503);
});

function login(
  port: number,
  host: string,
): Promise<{ readonly status: number; readonly location: string | null; readonly setCookie: string | null }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path: "/api/auth/github/login?returnTo=%2F",
        method: "GET",
        headers: { host, "x-forwarded-proto": "https" },
      },
      (response) => {
        response.resume();
        response.on("end", () => {
          const setCookie = response.headers["set-cookie"];
          resolve({
            status: response.statusCode ?? 0,
            location: typeof response.headers.location === "string" ? response.headers.location : null,
            setCookie: setCookie?.[0] ?? null,
          });
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}
