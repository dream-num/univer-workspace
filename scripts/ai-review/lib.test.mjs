import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCheckRunPayload,
  buildPiModelsConfig,
  buildPublishPlan,
  buildReviewPrompt,
  computeFindingFingerprint,
  DEFAULT_CHECK_RUN_NAME,
  evaluatePiRunFailure,
  extractPriorBotThreads,
  filterDiffForReview,
  formatBotMarker,
  formatCheckRunTitle,
  formatFallbackReviewBody,
  MAX_NITS,
  parseDiffRightLines,
  parsePiJsonl,
  parseReviewPayload,
  selectNestedAgentsPaths,
} from "./lib.mjs";

test("parseDiffRightLines records added and context right-side lines and ignores deletions and deleted files", () => {
  const diff = [
    "diff --git a/apps/workspace/src/server.ts b/apps/workspace/src/server.ts",
    "index 1111111..2222222 100644",
    "--- a/apps/workspace/src/server.ts",
    "+++ b/apps/workspace/src/server.ts",
    "@@ -10,4 +10,5 @@ function handle() {",
    " const unchanged = 1;",
    "-const removed = 2;",
    "+const addedA = 2;",
    "+const addedB = 3;",
    " return unchanged;",
    "@@ -40,2 +41,3 @@ function tail() {",
    " keep();",
    "+extra();",
    "\\ No newline at end of file",
    "diff --git a/deleted.ts b/deleted.ts",
    "deleted file mode 100644",
    "--- a/deleted.ts",
    "+++ /dev/null",
    "@@ -1,2 +0,0 @@",
    "-gone1();",
    "-gone2();",
    'diff --git "a/docs/file with space.md" "b/docs/file with space.md"',
    '--- "a/docs/file with space.md"',
    '+++ "b/docs/file with space.md"',
    "@@ -1,0 +1,2 @@",
    "+hello",
    "+world",
    "",
  ].join("\n");

  const index = parseDiffRightLines(diff);

  assert.deepEqual([...index.get("apps/workspace/src/server.ts")], [10, 11, 12, 13, 41, 42]);
  assert.equal(index.has("deleted.ts"), false);
  assert.deepEqual([...index.get("docs/file with space.md")], [1, 2]);
});

test("parseDiffRightLines preserves hunk state and file path across deleted SQL '--' comments and added '++' lines", () => {
  const diff = [
    "diff --git a/apps/workspace/server/src/db/sqlite/schema.sql b/apps/workspace/server/src/db/sqlite/schema.sql",
    "index 1111111..2222222 100644",
    "--- a/apps/workspace/server/src/db/sqlite/schema.sql",
    "+++ b/apps/workspace/server/src/db/sqlite/schema.sql",
    "@@ -1,4 +1,5 @@",
    " CREATE TABLE users (id TEXT PRIMARY KEY);",
    "--- old sql comment to delete",
    "+-- new sql comment",
    "+++ added plus-plus line inside hunk",
    " CREATE INDEX idx_users_id ON users(id);",
    "@@ -20,1 +21,2 @@",
    " SELECT 1;",
    "+SELECT 2;",
    "",
  ].join("\n");

  const index = parseDiffRightLines(diff);

  assert.equal(index.has("added plus-plus line inside hunk"), false);
  assert.deepEqual(
    [...index.get("apps/workspace/server/src/db/sqlite/schema.sql")],
    [1, 2, 3, 4, 21, 22],
  );
});

test("filterDiffForReview strips lockfiles, binaries, snapshots, dist, generated, and caps cleanly at file boundaries", () => {
  const mkSection = (path, bodyLines) =>
    [
      `diff --git a/${path} b/${path}`,
      `--- a/${path}`,
      `+++ b/${path}`,
      "@@ -1,1 +1,2 @@",
      ...bodyLines,
      "",
    ].join("\n");

  const lockSection = mkSection("pnpm-lock.yaml", ["+lockfile-change"]);
  const snapSection = mkSection("apps/cli/test/out.snap", ["+snapshot"]);
  const distSection = mkSection("packages/client/dist/index.js", ["+compiled"]);
  const genSection = mkSection("apps/workspace/generated/client.ts", ["+generated"]);
  const binarySection = [
    "diff --git a/assets/logo.png b/assets/logo.png",
    "Binary files a/assets/logo.png and b/assets/logo.png differ",
    "",
  ].join("\n");
  const gitBinarySection = [
    "diff --git a/assets/font.woff2 b/assets/font.woff2",
    "index 0000000..1111111 100644",
    "GIT binary patch",
    "literal 12",
    "TcmZQzU|<0R000000000000000",
    "",
  ].join("\n");
  const nestedLockSection = mkSection("apps/cli/pnpm-lock.yaml", ["+nested-lock"]);
  const keepNonDistSimilar = mkSection("src/distributed/helper.ts", ["+export const ok = true;"]);
  const keepSmall = mkSection("apps/workspace/src/a.ts", ["+const a = 1;"]);
  const keepLarge = mkSection("apps/workspace/src/b.ts", [`+const b = "${"x".repeat(200)}";`]);
  const keepSecondSmall = mkSection("apps/workspace/src/c.ts", ["+const c = 3;"]);

  const fullDiff = [
    lockSection,
    nestedLockSection,
    snapSection,
    distSection,
    genSection,
    binarySection,
    gitBinarySection,
    keepNonDistSimilar,
    keepSmall,
    keepLarge,
    keepSecondSmall,
  ].join("");

  const maxChars = keepNonDistSimilar.length + keepSmall.length + keepSecondSmall.length + 10;
  const result = filterDiffForReview(fullDiff, { maxChars });

  assert.equal(result.truncated, true);
  assert.deepEqual(result.includedFiles, [
    "src/distributed/helper.ts",
    "apps/workspace/src/a.ts",
    "apps/workspace/src/c.ts",
  ]);
  assert.deepEqual(result.skippedFiles, [
    "pnpm-lock.yaml",
    "apps/cli/pnpm-lock.yaml",
    "apps/cli/test/out.snap",
    "packages/client/dist/index.js",
    "apps/workspace/generated/client.ts",
    "assets/logo.png",
    "assets/font.woff2",
    "apps/workspace/src/b.ts",
  ]);
  assert.equal(result.diff, `${keepNonDistSimilar}${keepSmall}${keepSecondSmall}`);
  assert.ok(result.diff.length <= maxChars);
});

test("parsePiJsonl splits strictly on LF, preserves U+2028/U+2029 inside JSON strings, avoids double-counting turn_end, and tracks tools/aborts/errors", () => {
  const payloadWithUnicodeSeps = `{"verdict":"comment","summaryZh":"包含\u2028行分隔符与\u2029段分隔符","findings":[],"priorThreads":[]}`;
  const events = [
    { type: "session", version: 3, id: "s1", timestamp: "2026-12-25T00:00:00Z", cwd: "/tmp" },
    { type: "turn_start" },
    {
      type: "message_end",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Checking caller files..." },
          { type: "toolCall", id: "tc1", name: "read", arguments: { path: "a.ts" } },
          { type: "toolCall", id: "tc2", name: "grep", arguments: { pattern: "foo" } },
        ],
        usage: { input: 1000, output: 120, cacheRead: 200, cacheWrite: 0, totalTokens: 1320 },
        stopReason: "toolUse",
      },
    },
    {
      type: "turn_end",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Checking caller files..." },
          { type: "toolCall", id: "tc1", name: "read", arguments: { path: "a.ts" } },
          { type: "toolCall", id: "tc2", name: "grep", arguments: { pattern: "foo" } },
        ],
        usage: { input: 1000, output: 120, cacheRead: 200, cacheWrite: 0, totalTokens: 1320 },
        stopReason: "toolUse",
      },
      toolResults: [],
    },
    { type: "turn_start" },
    {
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: payloadWithUnicodeSeps }],
        usage: { input: 1500, output: 250, cacheRead: 400, cacheWrite: 0, totalTokens: 2150 },
        stopReason: "stop",
      },
    },
    {
      type: "turn_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: payloadWithUnicodeSeps }],
        usage: { input: 1500, output: 250, cacheRead: 400, cacheWrite: 0, totalTokens: 2150 },
        stopReason: "stop",
      },
      toolResults: [],
    },
    { type: "agent_settled", aborted: false },
  ];

  const raw = events.map((e, i) => `${JSON.stringify(e)}${i % 2 === 0 ? "\r\n" : "\n"}`).join("");
  const parsed = parsePiJsonl(raw);

  assert.equal(parsed.finalText, payloadWithUnicodeSeps);
  assert.equal(parsed.lastStopReason, "stop");
  assert.equal(parsed.hasUnrecoveredError, false);
  assert.deepEqual(parsed.usage, {
    inputTokens: 2500,
    outputTokens: 370,
    cacheReadTokens: 600,
    totalTokens: 3470,
  });
  assert.equal(parsed.assistantTurns, 2);
  assert.equal(parsed.toolCalls, 2);
  assert.equal(parsed.aborted, false);
  assert.deepEqual(parsed.errors, []);
});

test("parsePiJsonl clears prior toolUse turn text on subsequent error turn and evaluatePiRunFailure flags non-stop exits", () => {
  const raw = [
    { type: "turn_start" },
    {
      type: "message_end",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: 'Checking package.json {"type":"module"}...' },
          { type: "toolCall", id: "tc1", name: "read", arguments: { path: "package.json" } },
        ],
        usage: { input: 500, output: 40, totalTokens: 540 },
        stopReason: "toolUse",
      },
    },
    { type: "turn_start" },
    {
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        usage: { input: 0, output: 0, totalTokens: 0 },
        stopReason: "error",
        errorMessage: "429 Too Many Requests",
      },
    },
  ]
    .map((event) => JSON.stringify(event))
    .join("\n");

  const parsed = parsePiJsonl(raw);
  assert.equal(parsed.finalText, "");
  assert.equal(parsed.lastStopReason, "error");
  assert.equal(parsed.hasUnrecoveredError, true);
  assert.match(
    evaluatePiRunFailure({
      piResult: { exitCode: 0, timedOut: false, stderr: "" },
      parsedStream: parsed,
    }),
    /stopReason=error.*429/,
  );

  assert.match(
    evaluatePiRunFailure({
      piResult: { exitCode: 1, timedOut: false, stderr: "gateway down" },
      parsedStream: {
        finalText: '{"verdict":"approve","findings":[]}',
        lastStopReason: "stop",
        hasUnrecoveredError: false,
        aborted: false,
        errors: [],
      },
    }),
    /exited with code 1.*gateway down/,
  );

  assert.match(
    evaluatePiRunFailure({
      piResult: { exitCode: 0, timedOut: false, stderr: "" },
      parsedStream: {
        finalText: '{"verdict":"approve","findings":[]}',
        lastStopReason: "length",
        hasUnrecoveredError: false,
        aborted: false,
        errors: [],
      },
    }),
    /stopReason=length/,
  );

  const recoveredRaw = [
    {
      type: "message_update",
      assistantMessageEvent: { type: "error", reason: "temporary 503" },
    },
    { type: "auto_retry_end", success: true },
    { type: "turn_start" },
    {
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: '{"verdict":"approve","findings":[],"summaryZh":"通过"}' }],
        stopReason: "stop",
      },
    },
  ]
    .map((event) => JSON.stringify(event))
    .join("\n");

  const recovered = parsePiJsonl(recoveredRaw);
  assert.equal(recovered.lastStopReason, "stop");
  assert.equal(recovered.hasUnrecoveredError, false);
  assert.equal(
    evaluatePiRunFailure({
      piResult: { exitCode: 0, timedOut: false, stderr: "" },
      parsedStream: recovered,
    }),
    null,
  );
});

test("parsePiJsonl captures aborted runs, turn_end-only fallback, and error events", () => {
  const raw = [
    JSON.stringify({
      type: "turn_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "partial" }],
        usage: { input: 50, output: 10, cacheRead: 0, totalTokens: 60 },
        stopReason: "error",
        errorMessage: "upstream 503",
      },
    }),
    JSON.stringify({ type: "error", error: { message: "rate limit" } }),
    "{not valid json",
    JSON.stringify({ type: "agent_settled", aborted: true }),
  ].join("\n");

  const parsed = parsePiJsonl(raw);

  assert.equal(parsed.finalText, "partial");
  assert.equal(parsed.assistantTurns, 1);
  assert.equal(parsed.usage.totalTokens, 60);
  assert.equal(parsed.aborted, true);
  assert.equal(parsed.errors.length, 3);
  assert.match(parsed.errors[0], /upstream 503/);
  assert.match(parsed.errors[1], /rate limit/);
  assert.match(parsed.errors[2], /Malformed JSONL line 3/);
});

test("parseReviewPayload extracts the last fenced json block, normalizes paths/severities, drops invalid findings, and computes fallback fingerprints", () => {
  const finalText = [
    "Preliminary notes:",
    "```json",
    JSON.stringify({ verdict: "approve", findings: [], summaryZh: "stale" }),
    "```",
    "Final review:",
    "```json",
    JSON.stringify({
      verdict: "request-changes",
      summary_zh: "发现 1 个 P1 与 1 个 Nit。",
      findings: [
        {
          severity: "p1",
          path: "./apps/workspace/src/auth.ts",
          line: 42,
          end_line: 45,
          title: "Trusts client supplied role header",
          scenario: "Attacker sets x-role=admin to bypass ACL.",
          suggestion: "Derive role from authenticated session in DB.",
        },
        {
          severity: "P3",
          path: "apps/workspace/src/auth.ts",
          line: 10,
          title: "Invalid severity should be dropped",
        },
        {
          severity: "P0",
          path: "apps/workspace/src/auth.ts",
          line: 12,
          title: "   ",
        },
        {
          severity: "nit",
          path: "/apps/workspace/src/util.ts",
          line: "18",
          title: "Rename helper",
          fingerprint: "custom_fp-1",
        },
      ],
      prior_threads: [
        { thread_id: "PRRT_1", status: "partially fixed", note: "Guard added for POST only" },
        { thread_id: "PRRT_2", status: "invalid_status", note: "dropped" },
      ],
    }),
    "```",
  ].join("\n");

  const payload = parseReviewPayload(finalText);

  assert.equal(payload.verdict, "request_changes");
  assert.equal(payload.summaryZh, "发现 1 个 P1 与 1 个 Nit。");
  assert.equal(payload.findings.length, 2);

  assert.deepEqual(payload.findings[0], {
    severity: "P1",
    path: "apps/workspace/src/auth.ts",
    line: 42,
    endLine: 45,
    title: "Trusts client supplied role header",
    scenario: "Attacker sets x-role=admin to bypass ACL.",
    suggestion: "Derive role from authenticated session in DB.",
    fingerprint: computeFindingFingerprint(
      "apps/workspace/src/auth.ts",
      "P1",
      "Trusts client supplied role header",
    ),
  });
  assert.equal(payload.findings[0].fingerprint.length, 12);

  assert.deepEqual(payload.findings[1], {
    severity: "Nit",
    path: "apps/workspace/src/util.ts",
    line: 18,
    endLine: null,
    title: "Rename helper",
    scenario: "",
    suggestion: "",
    fingerprint: "custom_fp-1",
  });

  assert.deepEqual(payload.priorThreads, [
    { threadId: "PRRT_1", status: "partially_fixed", note: "Guard added for POST only" },
  ]);
});

test("parseReviewPayload parses direct JSON, falls back to balanced JSON in prose, and rejects unparseable output", () => {
  const direct = parseReviewPayload(
    JSON.stringify({ verdict: "approve", findings: [], priorThreads: [], summaryZh: "无问题。" }),
  );
  assert.equal(direct.verdict, "approve");
  assert.equal(direct.summaryZh, "无问题。");

  const withProse = parseReviewPayload(
    'Review complete: {"verdict":"comment","summaryZh":"已完成","findings":[],"priorThreads":[]} -- also saw {"type":"module"} in package.json',
  );
  assert.equal(withProse.verdict, "comment");
  assert.equal(withProse.summaryZh, "已完成");

  assert.throws(() => parseReviewPayload("No json here"), /Unable to parse review JSON/);
  assert.throws(() => parseReviewPayload("   "), /empty/);
  assert.throws(
    () => parseReviewPayload('{"type":"module"}'),
    /must include a valid "verdict".*"findings" array/,
  );
  assert.throws(
    () => parseReviewPayload('Checking package.json {"type":"module"}...'),
    /Unable to parse review JSON/,
  );
  assert.throws(
    () => parseReviewPayload('{"verdict":"comment"}'),
    /must include a valid "verdict".*"findings" array/,
  );
  assert.throws(
    () => parseReviewPayload('{"verdict":"unknown","findings":[]}'),
    /must include a valid "verdict".*"findings" array/,
  );
});

test("buildCheckRunPayload validates head_sha and conclusion and formats check titles", () => {
  const sha = "a".repeat(40);
  const payload = buildCheckRunPayload({
    headSha: sha,
    conclusion: "failure",
    title: formatCheckRunTitle({
      mode: "enforce",
      counts: { P0: 1, P1: 2, P2: 0, Nit: 1, blocking: 3 },
    }),
    summary: "x".repeat(70_000),
    detailsUrl: "https://github.com/dream-num/officelab/actions/runs/123",
  });

  assert.equal(payload.name, DEFAULT_CHECK_RUN_NAME);
  assert.equal(payload.head_sha, sha);
  assert.equal(payload.status, "completed");
  assert.equal(payload.conclusion, "failure");
  assert.match(payload.output.title, /\[Enforce\] Blocked by 1 P0, 2 P1/);
  assert.ok(payload.output.summary.length <= 60_000);
  assert.ok(payload.output.summary.endsWith("...(truncated)"));

  assert.throws(
    () => buildCheckRunPayload({ headSha: "not-a-sha", conclusion: "success", title: "ok" }),
    /Invalid check run head_sha/,
  );
  assert.throws(
    () => buildCheckRunPayload({ headSha: sha, conclusion: "skipped", title: "ok" }),
    /Invalid check run conclusion/,
  );
});

test("extractPriorBotThreads parses bot marker tags and ignores human review threads", () => {
  const graphqlThreads = [
    {
      id: "PRRT_human",
      isResolved: false,
      path: "apps/workspace/src/a.ts",
      line: 10,
      comments: { nodes: [{ body: "Looks good to me!" }] },
    },
    {
      id: "PRRT_bot_open",
      isResolved: false,
      path: "./apps/workspace/src/a.ts",
      line: 25,
      comments: {
        nodes: [
          { body: "**[P1] Race condition**\n\n<!-- officelab-ai-review:fp=abc123def456 -->" },
        ],
      },
    },
    {
      id: "PRRT_bot_resolved",
      isResolved: true,
      path: "apps/workspace/src/b.ts",
      line: null,
      originalLine: 88,
      comments: {
        nodes: [{ body: "**[P0] Leak**\n\n<!-- officelab-ai-review:fp=deadbeef1234 -->" }],
      },
    },
  ];

  const threads = extractPriorBotThreads(graphqlThreads);

  assert.deepEqual(threads, [
    {
      threadId: "PRRT_bot_open",
      path: "apps/workspace/src/a.ts",
      line: 25,
      fingerprint: "abc123def456",
      isResolved: false,
      body: "**[P1] Race condition**\n\n<!-- officelab-ai-review:fp=abc123def456 -->",
    },
    {
      threadId: "PRRT_bot_resolved",
      path: "apps/workspace/src/b.ts",
      line: 88,
      fingerprint: "deadbeef1234",
      isResolved: true,
      body: "**[P0] Leak**\n\n<!-- officelab-ai-review:fp=deadbeef1234 -->",
    },
  ]);
});

test("buildPublishPlan enforces Nit cap, deduplicates open prior threads, splits out-of-diff anchors, and enforces observe vs enforce policy", () => {
  const diffLineIndex = new Map([
    ["apps/workspace/src/a.ts", new Set([10, 11, 12, 20, 21, 22, 23, 24, 25, 26])],
  ]);

  const priorThreads = [
    {
      threadId: "PRRT_open_dup",
      path: "apps/workspace/src/a.ts",
      line: 10,
      fingerprint: "dup_open_fp",
      isResolved: false,
      body: "old",
    },
    {
      threadId: "PRRT_resolved_reappear",
      path: "apps/workspace/src/a.ts",
      line: 11,
      fingerprint: "resolved_fp",
      isResolved: true,
      body: "old resolved",
    },
  ];

  const findings = [
    {
      severity: "P1",
      path: "apps/workspace/src/a.ts",
      line: 10,
      endLine: null,
      title: "Already open duplicate",
      scenario: "Duplicate",
      suggestion: "",
      fingerprint: "dup_open_fp",
    },
    {
      severity: "P1",
      path: "apps/workspace/src/a.ts",
      line: 11,
      endLine: null,
      title: "Regression reappeared after prior resolution",
      scenario: "Re-introduced bug",
      suggestion: "Restore guard",
      fingerprint: "resolved_fp",
    },
    {
      severity: "P0",
      path: "apps/workspace/src/caller.ts",
      line: 99,
      endLine: null,
      title: "Unchanged caller broken by signature change",
      scenario: "Caller passes old arg order",
      suggestion: "Update caller",
      fingerprint: "out_of_diff_p0",
    },
    ...Array.from({ length: 7 }, (_, i) => ({
      severity: "Nit",
      path: "apps/workspace/src/a.ts",
      line: 20 + i,
      endLine: null,
      title: `Nit #${i + 1}`,
      scenario: "",
      suggestion: "",
      fingerprint: `nit_fp_${i + 1}`,
    })),
  ];

  const payload = {
    verdict: "request_changes",
    findings,
    priorThreads: [{ threadId: "PRRT_open_dup", status: "still_open", note: "Unchanged" }],
    summaryZh: "发现阻塞性问题。",
  };

  const meta = {
    prNumber: 752,
    headSha: "abcdef1234567890abcdef1234567890abcdef12",
    baseSha: "1111111111111111111111111111111111111111",
    model: "qwen3-coder",
    durationMs: 4200,
    usage: { inputTokens: 2000, outputTokens: 300, cacheReadTokens: 100, totalTokens: 2400 },
    truncated: true,
    skippedFiles: ["pnpm-lock.yaml"],
  };

  const observePlan = buildPublishPlan({
    payload,
    diffLineIndex,
    priorThreads,
    mode: "observe",
    meta,
  });

  assert.equal(observePlan.checkConclusion, "success");
  assert.equal(observePlan.reviewEvent, "COMMENT");
  assert.equal(observePlan.blockingCount, 2);
  assert.equal(observePlan.counts.P0, 1);
  assert.equal(observePlan.counts.P1, 1);
  assert.equal(observePlan.counts.Nit, MAX_NITS);
  assert.equal(observePlan.droppedDuplicates.length, 1);
  assert.equal(observePlan.droppedExcessNits.length, 2);
  assert.equal(observePlan.inlineComments.length, 6);
  assert.equal(observePlan.outOfDiffFindings.length, 1);
  assert.equal(observePlan.downgradedOutOfDiff, 1);
  assert.ok(observePlan.inlineComments[0].body.includes(formatBotMarker("resolved_fp")));
  assert.ok(observePlan.bodyMarkdown.includes("apps/workspace/src/caller.ts:99"));
  assert.ok(observePlan.bodyMarkdown.includes("PRRT_open_dup"));
  assert.ok(observePlan.bodyMarkdown.includes("pnpm-lock.yaml"));
  assert.equal(observePlan.metrics.schemaVersion, 1);
  assert.equal(observePlan.metrics.prNumber, 752);
  assert.equal(observePlan.metrics.truncated, true);

  const enforcePlan = buildPublishPlan({
    payload,
    diffLineIndex,
    priorThreads,
    mode: "enforce",
    meta,
  });
  assert.equal(enforcePlan.checkConclusion, "failure");
  assert.equal(enforcePlan.reviewEvent, "REQUEST_CHANGES");

  const fallbackBody = formatFallbackReviewBody(enforcePlan);
  assert.ok(fallbackBody.includes("apps/workspace/src/a.ts:11"));
  assert.ok(fallbackBody.includes(formatBotMarker("resolved_fp")));
});

test("buildPublishPlan never blocks on P2 or Nit in enforce mode and rejects unknown mode", () => {
  const payload = {
    verdict: "comment",
    findings: [
      {
        severity: "P2",
        path: "src/a.ts",
        line: 5,
        endLine: null,
        title: "Edge case test missing",
        scenario: "Null input untested",
        suggestion: "Add unit test",
        fingerprint: "p2_fp",
      },
      {
        severity: "Nit",
        path: "src/a.ts",
        line: 6,
        endLine: null,
        title: "Minor naming",
        scenario: "",
        suggestion: "",
        fingerprint: "nit_fp",
      },
    ],
    priorThreads: [],
    summaryZh: "仅有非阻塞建议。",
  };

  const plan = buildPublishPlan({
    payload,
    diffLineIndex: new Map([["src/a.ts", new Set([5, 6])]]),
    priorThreads: [],
    mode: "enforce",
    meta: { prNumber: 12, headSha: "aaaa", model: "fast-model" },
  });

  assert.equal(plan.blockingCount, 0);
  assert.equal(plan.checkConclusion, "success");
  assert.equal(plan.reviewEvent, "COMMENT");

  assert.throws(
    () =>
      buildPublishPlan({
        payload,
        diffLineIndex: new Map(),
        priorThreads: [],
        mode: "strict",
        meta: {},
      }),
    /Invalid review mode/,
  );
});

test("buildPiModelsConfig uses env interpolation and never embeds plaintext secrets", () => {
  const cfg = buildPiModelsConfig({
    baseUrl: "https://api.example.com/v1",
    modelId: "qwen3-coder-plus",
  });

  assert.deepEqual(cfg, {
    providers: {
      byol: {
        baseUrl: "https://api.example.com/v1",
        api: "openai-completions",
        apiKey: "$REVIEW_LLM_API_KEY",
        models: [{ id: "qwen3-coder-plus" }],
      },
    },
  });
});

test("selectNestedAgentsPaths matches only ancestor AGENTS.md files covering changed paths", () => {
  const available = [
    "apps/cli/AGENTS.md",
    "apps/workspace/AGENTS.md",
    "apps/workspace/web/src/features/agents/AGENTS.md",
    "apps/mcp/AGENTS.md",
  ];
  const changed = ["apps/workspace/web/src/features/agents/panel.tsx", "README.md"];

  assert.deepEqual(selectNestedAgentsPaths(changed, available), [
    "apps/workspace/AGENTS.md",
    "apps/workspace/web/src/features/agents/AGENTS.md",
  ]);
});

test("buildReviewPrompt includes trusted contracts, prior open threads, truncation notice, and strict JSON instructions", () => {
  const prompt = buildReviewPrompt({
    codeReviewMd: "# Code Review Contract",
    rootAgentsMd: "# Root Agents",
    nestedAgents: [{ path: "apps/workspace/AGENTS.md", content: "# Workspace Agents" }],
    prMeta: {
      number: 99,
      author: "alice",
      baseSha: "1111111",
      headSha: "2222222",
      title: "Fix retry loop",
      body: "Closes #1",
    },
    diff: "diff --git a/a.ts b/a.ts\n",
    skippedFiles: ["pnpm-lock.yaml"],
    truncated: true,
    openPriorThreads: [
      {
        threadId: "PRRT_1",
        path: "a.ts",
        line: 5,
        fingerprint: "fp123",
        body: "Old issue",
      },
    ],
  });

  assert.ok(prompt.includes("# Code Review Contract"));
  assert.ok(prompt.includes("# Root Agents"));
  assert.ok(prompt.includes("## apps/workspace/AGENTS.md"));
  assert.ok(prompt.includes("PRRT_1"));
  assert.ok(prompt.includes("pnpm-lock.yaml"));
  assert.ok(prompt.includes("truncated at file boundaries"));
  assert.ok(prompt.includes("summaryZh"));
});
