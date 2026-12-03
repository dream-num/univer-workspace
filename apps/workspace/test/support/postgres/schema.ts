import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";

export async function createPostgresTestSchema(connectionString: string) {
  const schema = `uvw_test_${randomUUID().replaceAll("-", "")}`;
  const scoped = new URL(connectionString);
  // The startup option applies to every connection opened by the pool.
  scoped.searchParams.set("options", `-c search_path=${schema}`);
  const admin = new Client({ connectionString });
  const pool = new Pool({ connectionString: scoped.href });
  let created = false;
  async function close() {
    try {
      await pool.end();
    } finally {
      try {
        if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await admin.end();
      }
    }
  }

  try {
    await admin.connect();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    const { rows } = await pool.query<{ name: string }>("SELECT current_schema() AS name");
    if (rows[0]?.name !== schema) throw new Error("PostgreSQL fixture search_path was not applied");
    return { connectionString: scoped.href, pool, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// Serialize CREATE DATABASE across parallel test workers: PostgreSQL locks template1
// exclusively while cloning it, so concurrent CREATE DATABASE calls fail with 55006.
const CREATE_DATABASE_LOCK_KEY = 0x55565744;

// The SDK uses the fixed collaboration schema. A disposable database isolates it along with product tables.
export async function createPostgresTestDatabase(connectionString: string) {
  const name = `uvw_test_${randomUUID().replaceAll("-", "")}`;
  const scoped = new URL(connectionString);
  scoped.pathname = `/${name}`;
  const admin = new Client({ connectionString });
  await admin.connect();
  try {
    await admin.query("SELECT pg_advisory_lock($1)", [CREATE_DATABASE_LOCK_KEY]);
    try {
      await admin.query(`CREATE DATABASE "${name}"`);
    } finally {
      await admin.query("SELECT pg_advisory_unlock($1)", [CREATE_DATABASE_LOCK_KEY]).catch(() => {});
    }
  } catch (error) {
    await admin.end();
    throw error;
  }
  return {
    connectionString: scoped.href,
    async close() {
      try {
        await admin.query(`DROP DATABASE "${name}"`);
      } finally {
        await admin.end();
      }
    },
  };
}
