import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  evaluatePrGuard,
  parseUnifiedDiff,
  renderPrGuardSummary,
  syncPrLabels,
} from "./pr-guard.mjs";

const script = fileURLToPath(new URL("./pr-guard.mjs", import.meta.url));

const TOKENS = {
  itSkip: ["it", "skip("].join("."),
  describeSkip: ["describe", "skip("].join("."),
  testOnly: ["test", "only("].join("."),
  testFixme: ["test", "fixme("].join("."),
  tsIgnore: ["@", "ts-ignore"].join(""),
  tsExpectError: ["@", "ts-expect-error"].join(""),
  eslintDisable: ["eslint", "disable"].join("-"),
  dshPkg: ["@deepseek-ai", "dsh-ui"].join("/"),
};

function makeAddedDiff(path, addedLines, startLine = 1) {
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${startLine},0 +${startLine},${addedLines.length} @@`,
    ...addedLines.map((line) => `+${line}`),
    "",
  ].join("\n");
}

function makeModifiedDiff(path, deletedLines, addedLines, startLine = 1) {
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${startLine},${deletedLines.length} +${startLine},${addedLines.length} @@`,
    ...deletedLines.map((line) => `-${line}`),
    ...addedLines.map((line) => `+${line}`),
    "",
  ].join("\n");
}

function makeDeletedDiff(path, deletedLines) {
  return [
    `diff --git a/${path} b/${path}`,
    "deleted file mode 100644",
    `--- a/${path}`,
    "+++ /dev/null",
    `@@ -1,${deletedLines.length} +0,0 @@`,
    ...deletedLines.map((line) => `-${line}`),
    "",
  ].join("\n");
}

test("classifies pure documentation changes as L0 and size:S", () => {
  const report = evaluatePrGuard({
    files: ["README.md", "docs/guide.md"],
    diffText: makeAddedDiff("docs/guide.md", ["# Guide", "Hello"]),
    prBody: "## Verification Evidence\n- [x] Reviewed locally\n",
  });
  assert.deepEqual(report, {
    schemaVersion: 1,
    riskTier: "L0",
    effectiveLoc: 2,
    sizeLabel: "size:S",
    labelsToAdd: ["size:S"],
    labelsToRemove: ["size:M", "size:L", "size:XL", "risk:high", "risk:test-weakened"],
    blockingViolations: [],
    warnings: [],
    triggers: [],
  });
});

test("excludes lockfiles, snapshots, dist, and generated files from effectiveLoc", () => {
  const bigLines = Array.from({ length: 600 }, (_, i) => `line ${i}`);
  const diffText = [
    makeAddedDiff("pnpm-lock.yaml", bigLines),
    makeAddedDiff("packages/dsh-runtime/pnpm-lock.yaml", bigLines),
    makeAddedDiff("apps/cli/test/cli.snap", bigLines),
    makeAddedDiff("apps/cli/dist/index.js", bigLines),
    makeAddedDiff("apps/workspace/generated/http/client.ts", bigLines),
    makeAddedDiff("apps/cli/src/index.ts", ["export const ok = true;"]),
  ].join("\n");

  const report = evaluatePrGuard({ diffText });
  assert.equal(report.effectiveLoc, 1);
  assert.equal(report.sizeLabel, "size:S");
  assert.equal(report.riskTier, "L1");
});

test("assigns size buckets and escalates >1000 LOC to L2 with missing reading guide warning", () => {
  const lines250 = Array.from({ length: 250 }, (_, i) => `const a${i} = ${i};`);
  const reportM = evaluatePrGuard({
    diffText: makeAddedDiff("apps/cli/src/m.ts", lines250),
  });
  assert.equal(reportM.sizeLabel, "size:M");
  assert.equal(reportM.riskTier, "L1");
  assert.deepEqual(reportM.warnings, []);

  const lines600 = Array.from({ length: 600 }, (_, i) => `const b${i} = ${i};`);
  const reportL = evaluatePrGuard({
    diffText: makeAddedDiff("apps/cli/src/l.ts", lines600),
    prBody: [
      "## Verification Evidence",
      "- [x] Passed static checks",
      "## Reading Guide",
      "<!-- comment only -->",
    ].join("\n"),
  });
  assert.equal(reportL.sizeLabel, "size:L");
  assert.equal(reportL.riskTier, "L1");
  assert.equal(reportL.warnings.length, 1);
  assert.equal(reportL.warnings[0].code, "missing_reading_guide");

  const reportLWithGuide = evaluatePrGuard({
    diffText: makeAddedDiff("apps/cli/src/l.ts", lines600),
    prBody: [
      "## Verification Evidence",
      "- [X] Passed static checks",
      "## Reading Guide",
      "Start with apps/cli/src/l.ts.",
    ].join("\n"),
  });
  assert.deepEqual(reportLWithGuide.warnings, []);

  const lines1001 = Array.from({ length: 1001 }, (_, i) => `const c${i} = ${i};`);
  const reportXL = evaluatePrGuard({
    diffText: makeAddedDiff("apps/cli/src/xl.ts", lines1001),
    prBody: "## Reading Guide\nKey file: apps/cli/src/xl.ts\n## Verification Evidence\n- [x] Done",
  });
  assert.equal(reportXL.sizeLabel, "size:XL");
  assert.equal(reportXL.riskTier, "L2");
  assert.ok(reportXL.triggers.includes("size_xl"));
  assert.ok(reportXL.labelsToAdd.includes("risk:high"));
});

test("escalates critical governance, CI, migration, and license paths to L2", () => {
  for (const criticalFile of [
    ".github/workflows/ci.yml",
    ".github/CODEOWNERS",
    ".agents/skills/review-pr/SKILL.md",
    ".claude/skills/review-pr",
    "CODE_REVIEW.md",
    "AGENTS.md",
    "apps/workspace/AGENTS.md",
    "scripts/verify.mjs",
    "scripts/pr-guard.mjs",
    "scripts/ci-docs-only.mjs",
    "scripts/ai-review/run-review.mjs",
    "scripts/check-agents-md.mjs",
    "scripts/update-sdk-dependencies.mjs",
    "scripts/update-univer-license.mjs",
    "apps/workspace/server/src/db/sqlite/migrations/v12-to-v13/migrate.ts",
    "apps/workspace/test/production-v12-migration.ts",
    "apps/workspace/server/src/db/postgres/schema.sql",
    "apps/cli/src/license.ts",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
  ]) {
    const report = evaluatePrGuard({
      files: [criticalFile],
      diffText: makeAddedDiff(criticalFile, ["change"]),
    });
    assert.equal(report.riskTier, "L2", `${criticalFile} must be L2`);
    assert.ok(report.triggers.includes("critical_path"), `${criticalFile} missing critical_path`);
    assert.ok(report.labelsToAdd.includes("risk:high"), `${criticalFile} missing risk:high`);
  }
});

test("detects test weakening markers, deleted test files, and net assertion loss", () => {
  const diffText = [
    makeAddedDiff(
      "apps/cli/test/run.test.ts",
      [
        `${TOKENS.itSkip}"a", () => {});`,
        `${TOKENS.describeSkip}"b", () => {});`,
        `${TOKENS.testOnly}"c", () => {});`,
        `${TOKENS.testFixme}"d", () => {});`,
        `// ${TOKENS.tsIgnore}`,
        `// ${TOKENS.tsExpectError}`,
        `/* ${TOKENS.eslintDisable} */`,
      ],
      10,
    ),
    makeDeletedDiff("apps/cli/test/removed.spec.ts", ["expect(1).toBe(1);"]),
    makeModifiedDiff(
      "apps/cli/test/assertions.test.ts",
      ["expect(a).toBe(1);", "expect(b).toBe(2);", "assert.equal(c, 3);"],
      ["expect(a).toBe(1);"],
    ),
  ].join("\n");

  const report = evaluatePrGuard({ diffText });
  assert.equal(report.riskTier, "L2");
  assert.deepEqual(report.blockingViolations, []);
  assert.ok(report.triggers.includes("test_weakened"));
  assert.ok(report.labelsToAdd.includes("risk:high"));
  assert.ok(report.labelsToAdd.includes("risk:test-weakened"));

  const codes = new Set(report.warnings.map((w) => w.code));
  for (const expectedCode of [
    "test_skip_added",
    "test_only_added",
    "test_fixme_added",
    "test_ts_ignore_added",
    "test_ts_expect_error_added",
    "test_eslint_disable_added",
    "test_file_deleted",
    "test_assertion_loss",
  ]) {
    assert.ok(codes.has(expectedCode), `missing warning code ${expectedCode}`);
  }
});

test("hard-blocks React 18 @deepseek-ai/* additions in Workspace Browser but ignores AGENTS.md", () => {
  const blocked = evaluatePrGuard({
    diffText: [
      makeAddedDiff(
        "apps/workspace/web/src/App.tsx",
        [`import { widget } from "${TOKENS.dshPkg}";`],
        24,
      ),
      makeAddedDiff("apps/workspace/package.json", [`  "${TOKENS.dshPkg}": "1.0.0",`], 40),
    ].join("\n"),
  });

  assert.equal(blocked.riskTier, "L2");
  assert.ok(blocked.triggers.includes("react18_contamination"));
  assert.equal(blocked.blockingViolations.length, 2);
  assert.deepEqual(
    blocked.blockingViolations.map(({ code, path, line }) => ({ code, path, line })),
    [
      { code: "react18_contamination", path: "apps/workspace/web/src/App.tsx", line: 24 },
      { code: "react18_contamination", path: "apps/workspace/package.json", line: 40 },
    ],
  );

  const docsMention = evaluatePrGuard({
    diffText: makeAddedDiff("apps/workspace/web/src/features/agents/AGENTS.md", [
      `Never import ${TOKENS.dshPkg} in Workspace Browser.`,
    ]),
  });
  assert.deepEqual(docsMention.blockingViolations, []);
  assert.equal(docsMention.riskTier, "L2");
});

test("warns when non-empty PR body has no checked Verification Evidence item", () => {
  const unchecked = evaluatePrGuard({
    files: ["apps/cli/src/a.ts"],
    prBody: "## Summary\nFix bug\n\n## Verification Evidence\n- [ ] Ran checks\n",
  });
  assert.equal(unchecked.warnings.length, 1);
  assert.equal(unchecked.warnings[0].code, "missing_verification_evidence");

  const checked = evaluatePrGuard({
    files: ["apps/cli/src/a.ts"],
    prBody: "## Summary\nFix bug\n\n## Verification Evidence\n- [x] Ran checks\n",
  });
  assert.deepEqual(checked.warnings, []);
});

test("parseUnifiedDiff handles deleted SQL comments inside hunks without misreading headers", () => {
  const diff = [
    "diff --git a/apps/workspace/server/src/db/postgres/schema.sql b/apps/workspace/server/src/db/postgres/schema.sql",
    "--- a/apps/workspace/server/src/db/postgres/schema.sql",
    "+++ b/apps/workspace/server/src/db/postgres/schema.sql",
    "@@ -1,3 +1,2 @@",
    "--- old sql comment",
    " SELECT 1;",
    "+++ added plus line",
  ].join("\n");
  const parsed = parseUnifiedDiff(diff);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].deleted, false);
  assert.deepEqual(parsed[0].deletedLines, [{ line: 1, text: "-- old sql comment" }]);
  assert.deepEqual(parsed[0].addedLines, [{ line: 2, text: "++ added plus line" }]);
});

test("syncPrLabels handles 403 read-only fork tokens gracefully and syncs only changed labels", async () => {
  const forkResult = await syncPrLabels({
    repository: "dream-num/officelab",
    prNumber: "42",
    token: "fork-token",
    labelsToAdd: ["size:S"],
    labelsToRemove: ["size:L"],
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }),
  });
  assert.deepEqual(forkResult, { applied: false, skippedReason: "list_labels_http_403" });

  const calls = [];
  const sameRepoResult = await syncPrLabels({
    repository: "dream-num/officelab",
    prNumber: "42",
    token: "repo-token",
    labelsToAdd: ["size:M", "risk:high"],
    labelsToRemove: ["size:S", "size:L", "risk:test-weakened"],
    fetchImpl: async (url, init = {}) => {
      calls.push({ url, method: init.method ?? "GET", body: init.body });
      if (!init.method || init.method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => [{ name: "size:S" }, { name: "risk:high" }],
        };
      }
      return { ok: true, status: 200, json: async () => [] };
    },
  });
  assert.deepEqual(sameRepoResult, {
    applied: true,
    added: ["size:M"],
    removed: ["size:S"],
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[1].body, JSON.stringify({ labels: ["size:M"] }));
  assert.equal(calls[2].method, "DELETE");
  assert.ok(calls[2].url.endsWith("/size%3AS"));
});

test("CLI writes GITHUB_STEP_SUMMARY and exits 1 only on blocking violations", () => {
  const dir = mkdtempSync(join(tmpdir(), "pr-guard-cli-"));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();

  try {
    git("init", "-q");
    mkdirSync(dirname(join(dir, "apps/workspace/web/src/main.tsx")), { recursive: true });
    writeFileSync(join(dir, "apps/workspace/web/src/main.tsx"), "export const v = 1;\n");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    const baseSha = git("rev-parse", "HEAD");

    writeFileSync(
      join(dir, "apps/workspace/web/src/main.tsx"),
      `import "${TOKENS.dshPkg}";\nexport const v = 2;\n`,
    );
    git("add", ".");
    git("commit", "-q", "-m", "contaminate");
    const headSha = git("rev-parse", "HEAD");

    const summaryFile = join(dir, "summary.md");
    const outputFile = join(dir, "output.txt");
    const failed = spawnSync(
      process.execPath,
      [script, "--base", baseSha, "--head", headSha, "--cwd", dir],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PR_BODY: "## Verification Evidence\n- [x] Checked\n",
          GITHUB_STEP_SUMMARY: summaryFile,
          GITHUB_OUTPUT: outputFile,
        },
      },
    );
    assert.equal(failed.status, 1, failed.stderr);
    const report = JSON.parse(failed.stdout);
    assert.equal(report.blockingViolations.length, 1);
    assert.match(readFileSync(summaryFile, "utf8"), /react18_contamination/);
    assert.match(readFileSync(outputFile, "utf8"), /risk_tier=L2/);
    assert.match(readFileSync(outputFile, "utf8"), /blocking_count=1/);
    assert.match(renderPrGuardSummary(report), /## PR Guard Report/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("extractMarkdownSection ignores # comments and headings inside fenced code blocks", () => {
  const prBody = [
    "## Context",
    "Example snippet:",
    "```markdown",
    "## Verification Evidence",
    "- [ ] example only inside fence",
    "```",
    "",
    "## Verification Evidence",
    "```bash",
    "# run static checks first",
    "node scripts/verify.mjs --stage static",
    "```",
    "- [x] `node scripts/verify.mjs --stage static` passed",
    "",
    "## Reading Guide",
    "~~~sh",
    "# comment inside tilde fence",
    "~~~",
    "Start with `apps/cli/src/a.ts`.",
  ].join("\n");

  const lines600 = Array.from({ length: 600 }, (_, i) => `const x${i} = ${i};`);
  const report = evaluatePrGuard({
    files: ["apps/cli/src/a.ts"],
    diffText: makeAddedDiff("apps/cli/src/a.ts", lines600),
    prBody,
  });

  assert.deepEqual(report.warnings, []);
});

test("keeps pure L0 documentation files containing 'migration' in their name as L0", () => {
  const files = ["docs/migration-notes.md", "apps/workspace/docs/storage-migration.md"];
  const diffText = [
    makeAddedDiff("docs/migration-notes.md", ["# Migration notes", "Updated docs."]),
    makeAddedDiff("apps/workspace/docs/storage-migration.md", ["Clarified backup step."]),
  ].join("\n");

  const report = evaluatePrGuard({
    files,
    diffText,
    prBody: "## Verification Evidence\n- [x] Docs checked\n",
  });

  assert.equal(report.riskTier, "L0");
  assert.deepEqual(report.triggers, []);
  assert.ok(!report.labelsToAdd.includes("risk:high"));
});

test("decodes octal-escaped non-ASCII git paths in unified diffs and CLI output", () => {
  const octalPath = '"b/apps/workspace/web/\\346\\265\\213\\350\\257\\225.ts"';
  const diffText = [
    'diff --git "a/apps/workspace/web/\\346\\265\\213\\350\\257\\225.ts" ' + octalPath,
    '--- "a/apps/workspace/web/\\346\\265\\213\\350\\257\\225.ts"',
    `+++ ${octalPath}`,
    "@@ -1,0 +1,1 @@",
    `+import "${TOKENS.dshPkg}";`,
    "",
  ].join("\n");

  const entries = parseUnifiedDiff(diffText);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, "apps/workspace/web/测试.ts");

  const report = evaluatePrGuard({ diffText });
  assert.equal(report.blockingViolations.length, 1);
  assert.equal(report.blockingViolations[0].path, "apps/workspace/web/测试.ts");
});
