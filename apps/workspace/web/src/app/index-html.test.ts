import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("index.html", () => {
  it("sets the document title to OfficeLab", () => {
    const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
    expect(title).toBe("OfficeLab");
  });
});
