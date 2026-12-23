import { decode } from "@msgpack/msgpack";
import { Pool } from "pg";
import type {
  ActivationEvent,
  ActivationUser,
  DailyCount,
  MetricKey,
  TimeRange,
} from "./metrics.js";
import type { MetricsStore, OpenMetricsStoreOptions } from "./store.js";

const SQL: Record<MetricKey, string> = {
  "users.registrations": `
    SELECT FLOOR(created_at / 86400000.0)::BIGINT AS day, COUNT(*)::BIGINT AS count
    FROM users
    WHERE kind = 'human' AND created_at >= $1 AND created_at < $2
    GROUP BY 1
    ORDER BY 1
  `,
  "documents.created": `
    SELECT FLOOR(created_at / 86400000.0)::BIGINT AS day, COUNT(*)::BIGINT AS count
    FROM resources
    WHERE created_at >= $1 AND created_at < $2
    GROUP BY 1
    ORDER BY 1
  `,
};

const NEW_USERS_SQL = `
  SELECT id, created_at
  FROM users
  WHERE kind = 'human' AND created_at >= $1 AND created_at < $2
  ORDER BY created_at, id
`;

const ACTIVATION_EVENTS_SQL = `
  SELECT nodes.created_by AS user_id, resources.created_at AS at
  FROM resources
  JOIN nodes ON nodes.id = resources.node_id
  WHERE resources.created_at >= $1 AND resources.created_at < $2
  UNION ALL
  SELECT created_by AS user_id, created_at AS at
  FROM worktree_node_intents
  WHERE created_at >= $1 AND created_at < $2
  UNION ALL
  SELECT actor_user_id AS user_id, created_at AS at
  FROM operations
  WHERE kind = 'replace_blob_content' AND state = 'completed'
    AND created_at >= $1 AND created_at < $2
  UNION ALL
  SELECT user_id, created_at_ms AS at
  FROM collaboration.history_records
  WHERE start_revision > 1 AND created_at_ms >= $1 AND created_at_ms < $2
`;

const WORKTREE_CHANGESETS_SQL = `
  SELECT created_at_ms AS at, payload
  FROM collaboration.worktree_changesets
  WHERE created_at_ms >= $1 AND created_at_ms < $2
`;

export function openPostgresMetricsStore(
  connectionString: string,
  options: OpenMetricsStoreOptions = {},
): MetricsStore {
  const pool = new Pool({
    connectionString,
    application_name: "univer-workspace-metrics-api",
    max: 4,
  });
  pool.on("error", (error) => {
    options.onConnectionError?.(error);
  });
  return {
    async dailyCounts(metric: MetricKey, range: TimeRange): Promise<readonly DailyCount[]> {
      const result = await pool.query<{
        readonly day: string | number;
        readonly count: string | number;
      }>(SQL[metric], [range.from, range.to]);
      return result.rows.map((row) => ({
        day: Number(row.day),
        count: Number(row.count),
      }));
    },
    async newUsers(range: TimeRange): Promise<readonly ActivationUser[]> {
      const result = await pool.query<{
        readonly id: string;
        readonly created_at: string | number;
      }>(NEW_USERS_SQL, [range.from, range.to]);
      return result.rows.map((row) => ({
        userId: row.id,
        registeredAt: Number(row.created_at),
      }));
    },
    async activationEvents(range: TimeRange): Promise<readonly ActivationEvent[]> {
      const events: ActivationEvent[] = [];
      const result = await pool.query<{
        readonly user_id: string;
        readonly at: string | number;
      }>(ACTIVATION_EVENTS_SQL, [range.from, range.to]);
      for (const row of result.rows) {
        events.push({ userId: row.user_id, at: Number(row.at) });
      }
      const worktree = await pool.query<{
        readonly at: string | number;
        readonly payload: Uint8Array;
      }>(WORKTREE_CHANGESETS_SQL, [range.from, range.to]);
      for (const row of worktree.rows) {
        const userId = worktreeChangesetAuthor(row.payload);
        if (userId !== undefined) {
          events.push({ userId, at: Number(row.at) });
        }
      }
      return events;
    },
    async check(): Promise<void> {
      await pool.query("SELECT 1");
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

function worktreeChangesetAuthor(payload: Uint8Array): string | undefined {
  try {
    const parsed: unknown = decode(payload);
    if (parsed !== null && typeof parsed === "object" && "userID" in parsed) {
      const userId = (parsed as { readonly userID?: unknown }).userID;
      if (typeof userId === "string" && userId !== "") return userId;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
