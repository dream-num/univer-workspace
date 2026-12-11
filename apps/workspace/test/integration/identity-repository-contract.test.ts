import { beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../server/src/db/sqlite/connection.js";
import { SqliteIdentityRepository } from "../../server/src/db/sqlite/identity/identity.repository.js";
import { openProductDatabase } from "../../server/src/db/index.js";
import type { IdentityRepository } from "../../server/src/modules/identity/index.js";
import { createPostgresTestSchema } from "../support/postgres/schema.js";

interface Fixture {
  readonly identity: IdentityRepository;
  exec(sql: string): void | Promise<void>;
  close(): void | Promise<void>;
}

function openSqlite(): Fixture {
  const database = new SqliteDatabase(":memory:");
  return {
    identity: new SqliteIdentityRepository(database),
    exec: (sql) => database.connection.exec(sql),
    close: () => database.close(),
  };
}

async function openPostgres(url: string): Promise<Fixture> {
  const schema = await createPostgresTestSchema(url);
  try {
    const product = await openProductDatabase({
      provider: "postgres",
      connectionString: schema.connectionString,
    });
    return {
      identity: product.repositories.identity,
      async exec(sql) {
        await schema.pool.query(sql);
      },
      async close() {
        try {
          await product.close();
        } finally {
          await schema.close();
        }
      },
    };
  } catch (error) {
    await schema.close();
    throw error;
  }
}

const postgresUrl = process.env.WORKSPACE_TEST_POSTGRES_URL;
const backends = [
  { name: "SQLite", open: openSqlite },
  {
    name: "PostgreSQL",
    open: postgresUrl ? () => openPostgres(postgresUrl) : undefined,
  },
];

for (const { name, open } of backends) {
  describe.skipIf(!open)(`${name} identity account linking`, () => {
    let fixture: Fixture;

    beforeEach(async ({ onTestFinished }) => {
      fixture = await open!();
      onTestFinished(fixture.close);
      await fixture.exec(`
        INSERT INTO users (id, username, display_name, email, kind, created_at, updated_at) VALUES
          ('alice', 'Alice', 'Alice', 'alice@example.com', 'human', 1, 1),
          ('bob', 'Bob', 'Bob', NULL, 'human', 1, 1),
          ('carol', 'Carol', 'Carol', 'carol@example.com', 'human', 1, 1),
          ('dave', 'Dave', 'Dave', 'dave@example.com', 'human', 1, 1),
          ('frank', 'Frank', 'Frank', NULL, 'human', 1, 1);
        INSERT INTO external_identities
          (provider, provider_subject, user_id, provider_username, created_at, updated_at) VALUES
          ('github', 'dave-gh', 'dave', 'dave-gh', 1, 1),
          ('github', 'frank-gh', 'frank', 'frank-gh', 1, 1);
      `);
    });

    it("fills an unset address only while no other account holds it", async () => {
      await expect(
        fixture.identity.attachUserEmail("bob", "bob@example.com", 2)
      ).resolves.toBe(true);
      await expect(
        fixture.identity.attachUserEmail("bob", "other@example.com", 3)
      ).resolves.toBe(false);
      await expect(
        fixture.identity.attachUserEmail("alice", "carol@example.com", 3)
      ).resolves.toBe(false);
      await expect(
        fixture.identity.attachUserEmail("carol", "Alice@Example.com", 3)
      ).resolves.toBe(false);
      await expect(
        fixture.identity.attachUserEmail("missing", "missing@example.com", 3)
      ).resolves.toBe(false);

      expect(await fixture.identity.findUserByEmail("BOB@example.com")).toMatchObject({
        id: "bob",
      });
      expect(await fixture.identity.findUserByEmail("carol@example.com")).toMatchObject({
        id: "carol",
      });
    });

    it("links a new provider subject without replacing one the account already has", async () => {
      await expect(
        fixture.identity.linkExternalIdentityIfAbsent({
          provider: "github",
          userId: "bob",
          providerSubject: "bob-gh",
          providerUsername: "bob-gh",
          updatedAt: 2,
        })
      ).resolves.toBe(true);
      await expect(
        fixture.identity.linkExternalIdentityIfAbsent({
          provider: "github",
          userId: "bob",
          providerSubject: "bob-gh-2",
          providerUsername: "bob-gh-2",
          updatedAt: 3,
        })
      ).resolves.toBe(false);
      await expect(
        fixture.identity.linkExternalIdentityIfAbsent({
          provider: "github",
          userId: "alice",
          providerSubject: "bob-gh",
          providerUsername: "bob-gh",
          updatedAt: 3,
        })
      ).resolves.toBe(false);
      await expect(
        fixture.identity.linkExternalIdentityIfAbsent({
          provider: "google",
          userId: "bob",
          providerSubject: "bob-google",
          providerUsername: "bob-google",
          updatedAt: 3,
        })
      ).resolves.toBe(true);

      expect(await fixture.identity.findExternalIdentity("github", "bob-gh")).toMatchObject({
        user: { id: "bob" },
        providerUsername: "bob-gh",
      });
      expect(await fixture.identity.authenticationMethods("bob")).toEqual({
        password: false,
        email: null,
        externalIdentities: [
          { provider: "github", providerUsername: "bob-gh" },
          { provider: "google", providerUsername: "bob-google" },
        ],
      });
      expect(
        await fixture.identity.findExternalIdentity("github", "bob-gh-2")
      ).toBeNull();
    });

    it("stores a verified address when creating a provider account", async () => {
      await fixture.identity.createExternalUser({
        provider: "google",
        user: {
          id: "gina",
          username: "gina",
          displayName: "Gina",
          avatarUrl: null,
        },
        providerSubject: "gina-google",
        providerUsername: "gina-google",
        email: "gina@example.com",
        personalSpace: { id: "gina-space", name: "Gina" },
        session: {
          id: "gina-session",
          secretHash: "hash",
          createdAt: 2,
          expiresAt: 3,
          writeSource: "browser",
        },
        createdAt: 2,
      });

      expect(await fixture.identity.findUserByEmail("GINA@example.com")).toMatchObject({
        id: "gina",
      });
      expect(await fixture.identity.authenticationMethods("gina")).toEqual({
        password: false,
        email: "gina@example.com",
        externalIdentities: [
          { provider: "google", providerUsername: "gina-google" },
        ],
      });
    });

    it("counts a verified address as another sign-in method when unlinking", async () => {
      await expect(
        fixture.identity.removeExternalIdentity("dave", "github", {
          passwordAuthEnabled: false,
          emailAuthEnabled: false,
        })
      ).resolves.toBe(false);
      await expect(
        fixture.identity.removeExternalIdentity("frank", "github", {
          passwordAuthEnabled: false,
          emailAuthEnabled: true,
        })
      ).resolves.toBe(false);

      await expect(
        fixture.identity.removeExternalIdentity("dave", "github", {
          passwordAuthEnabled: false,
          emailAuthEnabled: true,
        })
      ).resolves.toBe(true);
      expect(await fixture.identity.findExternalIdentity("github", "dave-gh")).toBeNull();
    });
  });
}
