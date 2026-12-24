import { HttpError } from "./http-error.js";

export const DAY_MS = 86_400_000;

export const METRICS = {
  "users.registrations": {
    path: "/metrics-api/users/registrations",
    description: "Daily count of human user registrations (users.kind = 'human').",
  },
  "documents.created": {
    path: "/metrics-api/documents/created",
    description:
      "Daily count of new document resources. Every resources row is counted, including uploaded Blob files; pure folder Nodes have no Resource and are excluded.",
  },
} as const;

export type MetricKey = keyof typeof METRICS;

export const ACTIVATION_METRIC = {
  name: "users.activation",
  path: "/metrics-api/users/activation",
  description:
    "Daily share of new human user registrations that created or edited a file within the activation window.",
} as const;

export interface TimeRange {
  readonly from: number;
  readonly to: number;
}

export interface DailyCount {
  /** Days since 1970-01-01 in UTC. */
  readonly day: number;
  readonly count: number;
}

export interface DailyBucket {
  readonly date: string;
  readonly count: number;
}

export interface DailyMetricResult {
  readonly total: number;
  readonly buckets: readonly DailyBucket[];
}

export interface ActivationUser {
  readonly userId: string;
  readonly registeredAt: number;
}

export interface ActivationEvent {
  readonly userId: string;
  readonly at: number;
}

export interface ActivationBucket {
  readonly date: string;
  readonly newUsers: number;
  readonly activatedUsers: number;
  readonly activationRate: number | null;
}

export interface ActivationResult {
  readonly totalNewUsers: number;
  readonly totalActivatedUsers: number;
  readonly activationRate: number | null;
  readonly buckets: readonly ActivationBucket[];
}

const EPOCH_MS = /^\d+$/u;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/u;
const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/iu;

export function parseTimeRange(query: Record<string, unknown>): TimeRange {
  const from = parseBoundary(queryValue(query, "from"), "from");
  const to = parseBoundary(queryValue(query, "to"), "to");
  if (!(from < to)) {
    throw new HttpError(400, "INVALID_TIME_RANGE", '"from" must be earlier than "to"');
  }
  return { from, to };
}

export function parseActivationWindow(query: Record<string, unknown>): number {
  const value = query.windowDays;
  if (value === undefined) return 1;
  if (typeof value !== "string" || !/^\d+$/u.test(value)) {
    throw invalidActivationWindow();
  }
  const days = Number(value);
  if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
    throw invalidActivationWindow();
  }
  return days;
}

export function activationActivityRange(range: TimeRange, windowDays: number): TimeRange {
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  return { from: range.from, to: (lastDay + windowDays) * DAY_MS };
}

function queryValue(query: Record<string, unknown>, name: string): string {
  const value = query[name];
  if (value === undefined || value === "") {
    throw new HttpError(400, "INVALID_TIME_RANGE", `Query parameter "${name}" is required`);
  }
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_TIME_RANGE", `Query parameter "${name}" must be set once`);
  }
  return value;
}

function parseBoundary(value: string, boundary: "from" | "to"): number {
  if (EPOCH_MS.test(value)) {
    const milliseconds = Number(value);
    if (!Number.isSafeInteger(milliseconds)) {
      throw invalidBoundary(boundary);
    }
    return milliseconds;
  }
  if (DATE_ONLY.test(value)) {
    const milliseconds = Date.parse(`${value}T00:00:00.000Z`);
    if (
      !Number.isFinite(milliseconds) ||
      new Date(milliseconds).toISOString().slice(0, 10) !== value
    ) {
      throw invalidBoundary(boundary);
    }
    // A date-only "to" includes the named day, so the exclusive upper bound is the next day.
    return boundary === "to" ? milliseconds + DAY_MS : milliseconds;
  }
  if (!ISO_INSTANT.test(value)) {
    throw invalidBoundary(boundary);
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) {
    throw invalidBoundary(boundary);
  }
  return milliseconds;
}

function invalidBoundary(boundary: "from" | "to"): HttpError {
  return new HttpError(
    400,
    "INVALID_TIME_RANGE",
    `Query parameter "${boundary}" must be an epoch-millisecond integer, a UTC date (YYYY-MM-DD), or an ISO 8601 timestamp with a timezone`,
  );
}

function invalidActivationWindow(): HttpError {
  return new HttpError(
    400,
    "INVALID_ACTIVATION_WINDOW",
    'Query parameter "windowDays" must be an integer between 1 and 365',
  );
}

export function buildDailyBuckets(
  range: TimeRange,
  counts: readonly DailyCount[],
): DailyMetricResult {
  const countByDay = new Map(counts.map(({ day, count }) => [day, count]));
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const buckets: DailyBucket[] = [];
  let total = 0;
  for (let day = firstDay; day <= lastDay; day++) {
    const count = countByDay.get(day) ?? 0;
    total += count;
    buckets.push({
      date: new Date(day * DAY_MS).toISOString().slice(0, 10),
      count,
    });
  }
  return { total, buckets };
}

export function buildActivationResult(
  range: TimeRange,
  windowDays: number,
  users: readonly ActivationUser[],
  events: readonly ActivationEvent[],
): ActivationResult {
  const firstDay = Math.floor(range.from / DAY_MS);
  const lastDay = Math.floor((range.to - 1) / DAY_MS);
  const usersByDay = new Map<number, ActivationUser[]>();
  for (const user of users) {
    const day = Math.floor(user.registeredAt / DAY_MS);
    const bucket = usersByDay.get(day);
    if (bucket) bucket.push(user);
    else usersByDay.set(day, [user]);
  }
  const eventsByUser = new Map<string, number[]>();
  for (const event of events) {
    const timestamps = eventsByUser.get(event.userId);
    if (timestamps) timestamps.push(event.at);
    else eventsByUser.set(event.userId, [event.at]);
  }
  for (const timestamps of eventsByUser.values()) {
    timestamps.sort((left, right) => left - right);
  }
  const buckets: ActivationBucket[] = [];
  let totalNewUsers = 0;
  let totalActivatedUsers = 0;
  for (let day = firstDay; day <= lastDay; day++) {
    const cohort = usersByDay.get(day) ?? [];
    const windowEnd = (day + windowDays) * DAY_MS;
    let activatedUsers = 0;
    for (const user of cohort) {
      const firstEvent = firstAtOrAfter(eventsByUser.get(user.userId), user.registeredAt);
      if (firstEvent !== undefined && firstEvent < windowEnd) activatedUsers++;
    }
    const newUsers = cohort.length;
    totalNewUsers += newUsers;
    totalActivatedUsers += activatedUsers;
    buckets.push({
      date: new Date(day * DAY_MS).toISOString().slice(0, 10),
      newUsers,
      activatedUsers,
      activationRate: newUsers === 0 ? null : activatedUsers / newUsers,
    });
  }
  return {
    totalNewUsers,
    totalActivatedUsers,
    activationRate: totalNewUsers === 0 ? null : totalActivatedUsers / totalNewUsers,
    buckets,
  };
}

function firstAtOrAfter(timestamps: readonly number[] | undefined, at: number): number | undefined {
  if (timestamps === undefined) return undefined;
  let low = 0;
  let high = timestamps.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (timestamps[middle]! < at) low = middle + 1;
    else high = middle;
  }
  return timestamps[low];
}
