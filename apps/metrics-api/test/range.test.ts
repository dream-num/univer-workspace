import { describe, expect, it } from "vitest";
import { HttpError } from "../src/http-error.js";
import { buildDailyBuckets, DAY_MS, parseTimeRange } from "../src/metrics.js";

describe("parseTimeRange", () => {
  it("treats date-only bounds as UTC days and includes the to date", () => {
    expect(parseTimeRange({ from: "2026-01-01", to: "2026-01-02" })).toEqual({
      from: Date.parse("2026-01-01T00:00:00.000Z"),
      to: Date.parse("2026-01-03T00:00:00.000Z"),
    });
  });

  it("accepts epoch milliseconds and ISO timestamps with an offset", () => {
    const expected = Date.parse("2026-01-01T00:00:00.000Z");
    expect(
      parseTimeRange({
        from: String(expected),
        to: String(expected + DAY_MS),
      }),
    ).toEqual({ from: expected, to: expected + DAY_MS });
    expect(
      parseTimeRange({
        from: "2026-01-01T08:00:00+08:00",
        to: "2026-01-02T08:00:00+08:00",
      }),
    ).toEqual({ from: expected, to: expected + DAY_MS });
  });

  it.each([
    {},
    { from: "2026-01-01" },
    { from: "2026-01-02", to: "2026-01-01" },
    {
      from: "2026-01-01T00:00:00Z",
      to: "2026-01-01T00:00:00Z",
    },
    { from: "2026-02-30", to: "2026-03-01" },
    { from: "2026-01-01T00:00:00", to: "2026-01-02" },
    { from: "yesterday", to: "today" },
    { from: ["2026-01-01"], to: "2026-01-02" },
  ])("rejects invalid bounds %j", (query) => {
    expect(() => parseTimeRange(query)).toThrow(HttpError);
  });
});

describe("buildDailyBuckets", () => {
  it("returns one UTC bucket per day in the range and fills missing days", () => {
    const range = {
      from: Date.parse("2026-01-01T12:00:00.000Z"),
      to: Date.parse("2026-01-04T00:00:00.000Z"),
    };
    expect(
      buildDailyBuckets(range, [
        { day: Math.floor(Date.parse("2026-01-01T00:00:00.000Z") / DAY_MS), count: 2 },
        { day: Math.floor(Date.parse("2026-01-02T00:00:00.000Z") / DAY_MS), count: 3 },
      ]),
    ).toEqual({
      total: 5,
      buckets: [
        { date: "2026-01-01", count: 2 },
        { date: "2026-01-02", count: 3 },
        { date: "2026-01-03", count: 0 },
      ],
    });
  });
});
