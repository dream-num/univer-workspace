import { describe, expect, it } from "vitest";
import { HttpError } from "../src/http-error.js";
import {
  activationActivityRange,
  buildActivationResult,
  parseActivationWindow,
} from "../src/metrics.js";

describe("parseActivationWindow", () => {
  it("defaults to same-day activation and accepts 1 to 365 days", () => {
    expect(parseActivationWindow({})).toBe(1);
    expect(parseActivationWindow({ windowDays: "7" })).toBe(7);
    expect(parseActivationWindow({ windowDays: "365" })).toBe(365);
  });

  it.each([
    { windowDays: "0" },
    { windowDays: "366" },
    { windowDays: "abc" },
    { windowDays: ["2"] },
  ])("rejects invalid window %j", (query) => {
    expect(() => parseActivationWindow(query)).toThrow(HttpError);
  });
});

describe("buildActivationResult", () => {
  const user1 = { userId: "user-1", registeredAt: Date.parse("2026-01-01T10:00:00.000Z") };
  const user2 = { userId: "user-2", registeredAt: Date.parse("2026-01-01T11:00:00.000Z") };
  const user3 = { userId: "user-3", registeredAt: Date.parse("2026-01-01T12:00:00.000Z") };
  const events = [
    { userId: "user-1", at: Date.parse("2026-01-02T08:00:00.000Z") },
    { userId: "user-2", at: Date.parse("2026-01-01T12:00:00.000Z") },
    { userId: "user-3", at: Date.parse("2026-01-01T09:00:00.000Z") },
  ];
  const range = {
    from: Date.parse("2026-01-01T00:00:00.000Z"),
    to: Date.parse("2026-01-02T00:00:00.000Z"),
  };

  it("counts same-day activation and ignores events before registration", () => {
    expect(buildActivationResult(range, 1, [user1, user2, user3], events)).toEqual({
      totalNewUsers: 3,
      totalActivatedUsers: 1,
      activationRate: 1 / 3,
      buckets: [
        {
          date: "2026-01-01",
          newUsers: 3,
          activatedUsers: 1,
          activationRate: 1 / 3,
        },
      ],
    });
  });

  it("extends activation into later days with windowDays", () => {
    expect(buildActivationResult(range, 2, [user1, user2, user3], events)).toEqual({
      totalNewUsers: 3,
      totalActivatedUsers: 2,
      activationRate: 2 / 3,
      buckets: [
        {
          date: "2026-01-01",
          newUsers: 3,
          activatedUsers: 2,
          activationRate: 2 / 3,
        },
      ],
    });
  });

  it("returns a null rate for a day without new users", () => {
    expect(
      buildActivationResult(
        {
          from: Date.parse("2026-01-03T00:00:00.000Z"),
          to: Date.parse("2026-01-04T00:00:00.000Z"),
        },
        1,
        [],
        [],
      ),
    ).toEqual({
      totalNewUsers: 0,
      totalActivatedUsers: 0,
      activationRate: null,
      buckets: [
        {
          date: "2026-01-03",
          newUsers: 0,
          activatedUsers: 0,
          activationRate: null,
        },
      ],
    });
  });
});

describe("activationActivityRange", () => {
  it("extends to the end of the last cohort's activation window", () => {
    expect(
      activationActivityRange(
        {
          from: Date.parse("2026-01-01T00:00:00.000Z"),
          to: Date.parse("2026-01-04T00:00:00.000Z"),
        },
        2,
      ),
    ).toEqual({
      from: Date.parse("2026-01-01T00:00:00.000Z"),
      to: Date.parse("2026-01-05T00:00:00.000Z"),
    });
  });
});
