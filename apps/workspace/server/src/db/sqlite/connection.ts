import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION } from "./schema-version.js";

export { CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION } from "./schema-version.js";

type Synchronous<T> = T extends PromiseLike<unknown> ? never : T;

export class SqliteDatabase {
  readonly connection: DatabaseSync;
  private _closed = false;

  constructor(filename: string) {
    this.connection = new DatabaseSync(filename);
    try {
      this.connection.exec("PRAGMA foreign_keys = ON");
      this.connection.exec("PRAGMA busy_timeout = 5000");
      if (filename !== ":memory:") {
        this.connection.exec("PRAGMA journal_mode = WAL");
      }
      this.connection.exec(readSchema());
      const version = this.connection
        .prepare("PRAGMA user_version")
        .get() as { readonly user_version: number };
      if (version.user_version !== CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION) {
        throw new Error(
          `Unsupported product database version ${version.user_version}; expected ${CURRENT_SQLITE_PRODUCT_SCHEMA_VERSION}.`
        );
      }
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  // This connection is shared across requests. No transaction may span an await.
  transaction<T>(operation: (database: DatabaseSync) => Synchronous<T>): T {
    this._assertOpen();
    if (this.connection.isTransaction) {
      throw new Error("Nested product database transactions are not supported");
    }

    this.connection.exec("BEGIN IMMEDIATE");
    try {
      const result = operation(this.connection);
      this.connection.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.connection.isTransaction) this.connection.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this.connection.close();
  }

  private _assertOpen(): void {
    if (this._closed) throw new Error("Product database is closed");
  }
}

function readSchema(): string {
  const directory = dirname(fileURLToPath(import.meta.url));
  return readFileSync(`${directory}/schema.sql`, "utf8");
}
