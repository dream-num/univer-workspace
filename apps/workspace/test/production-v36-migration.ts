import { openWorkspaceDatabase } from "../dist/server/db/sqlite/initialize.js";
import { verifyV36Migration } from "./support/v36-migration-checks.js";

verifyV36Migration(openWorkspaceDatabase);
console.log("Production V36 migration checks passed.");
