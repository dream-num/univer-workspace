import assert from "node:assert/strict";

/**
 * Drops the V37 spaces.link_sharing column and restores the pre-V37 personal-only
 * node_link_sharing trigger so a schema.sql-built fixture reads as V36.
 */
export const DROP_V37_SQL = `
  ALTER TABLE spaces DROP COLUMN link_sharing;
  CREATE TRIGGER IF NOT EXISTS node_link_sharing_personal_only_insert
  BEFORE INSERT ON node_link_sharing
  BEGIN
    SELECT CASE
      WHEN NOT EXISTS (
        SELECT 1
        FROM nodes AS node
        JOIN spaces AS space ON space.id = node.space_id
        WHERE node.id = NEW.node_id
          AND space.type = 'personal'
      )
      THEN RAISE(ABORT, 'link sharing must target a personal-space node')
    END;
  END;
`;

export function withoutV37Columns(table: string, rows: readonly Record<string, unknown>[]) {
  return rows.map((row) => {
    const rest = { ...row };
    if (table === "spaces" && "link_sharing" in rest) {
      assert.equal(rest.link_sharing, "off");
      delete rest.link_sharing;
    }
    return rest;
  });
}
