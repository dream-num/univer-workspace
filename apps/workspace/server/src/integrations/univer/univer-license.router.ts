import express, { type Router } from "express";

import type { UniverLicenseProvider } from "./univer-license-provider.js";

/** Runtime browser License only; the server License key never leaves the server. */
export function createUniverLicenseRouter(options: {
  readonly license: Pick<UniverLicenseProvider, "current">;
}): Router {
  const router = express.Router();
  router.get("/univer-license", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.json({ license: options.license.current().license });
  });
  return router;
}
