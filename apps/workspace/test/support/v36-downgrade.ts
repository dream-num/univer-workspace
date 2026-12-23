import { DROP_V37_SQL } from "./v37-downgrade.js";

/** Drops the V37 metric indexes and the V36 sign-in code table so a schema.sql-built fixture reads as V35. */
export const DROP_V36_SQL = `${DROP_V37_SQL}
  DROP TABLE sign_in_codes;
`;
