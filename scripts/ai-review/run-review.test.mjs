import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const runReviewScript = fileURLToPath(new URL("./run-review.mjs", import.meta.url));

function writeTextFile(root, relPath, content) {
  const fullPath = join(root, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
  return fullPath;
}

function createTempGitRepo() {
  const root = mkdtempSync(join(tmpdir(), "officelab-run-review-test-"));
  const repoDir = join(root, "repo");
  mkdirSync(repoDir, { recursive: true });

  const git = (...args) =>
    execFileSync("git", ["-C", repoDir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test Bot");

  writeTextFile(repoDir, "CODE_REVIEW.md", "# Trusted Review Contract\n");
  writeTextFile(repoDir, "AGENTS.md", "# Root Agents\n");
  writeTextFile(repoDir, "apps/workspace/AGENTS.md", "# Workspace Nested Agents\n");
  writeTextFile(repoDir, "apps/workspace/src/auth.ts", "export const role = 'user';\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD");

  writeTextFile(
    repoDir,
    "apps/workspace/src/auth.ts",
    "export const role = 'user';\nexport function check(x: string) { return x === 'admin'; }\n",
  );
  writeTextFile(repoDir, "apps/workspace/功能 目录/文件.ts", "export const ok = true;\n");
  git("add", ".");
  git("commit", "-q", "-m", "head");
  const headSha = git("rev-parse", "HEAD");

  return { root, repoDir, baseSha, headSha };
}

function createExecutable(dir, name, content) {
  const fullPath = join(dir, name);
  writeFileSync(fullPath, content, { encoding: "utf8", mode: 0o755 });
  chmodSync(fullPath, 0o755);
  return fullPath;
}

function runCli({ args = [], env = {} }) {
  return spawnSync(process.execPath, [runReviewScript, ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      ...env,
    },
  });
}

test("run-review --dry-run --mock-pi-output enforces observe vs enforce exit codes and writes metrics and summary", () => {
  const { root, repoDir, baseSha, headSha } = createTempGitRepo();
  try {
    const mockFile = join(root, "valid-p1.jsonl");
    writeFileSync(
      mockFile,
      `${JSON.stringify({
        type: "message_end",
        message: {
          role: "assistant",
          stopReason: "stop",
          usage: { input: 200, output: 50, totalTokens: 250 },
          content: [
            {
              type: "text",
              text: JSON.stringify({
                verdict: "request_changes",
                summaryZh: "发现 1 个阻塞缺陷。",
                findings: [
                  {
                    severity: "P1",
                    path: "apps/workspace/src/auth.ts",
                    line: 2,
                    title: "Trusts raw role string",
                    scenario: "Client can pass admin string directly.",
                    suggestion: "Derive role from session.",
                  },
                ],
                priorThreads: [],
              }),
            },
          ],
        },
      })}\n`,
      "utf8",
    );

    const observeSummary = join(root, "observe-summary.md");
    const observeMetricsDir = join(root, "observe-metrics");
    const observeRes = runCli({
      args: ["--dry-run", "--mock-pi-output", mockFile],
      env: {
        BASE_SHA: baseSha,
        HEAD_SHA: headSha,
        PR_WORKDIR: repoDir,
        TRUSTED_BASE_DIR: repoDir,
        PR_NUMBER: "42",
        REVIEW_ENFORCE_MODE: "observe",
        METRICS_DIR: observeMetricsDir,
        GITHUB_STEP_SUMMARY: observeSummary,
      },
    });
    assert.equal(observeRes.status, 0, observeRes.stderr);
    const observeOut = JSON.parse(observeRes.stdout);
    assert.equal(observeOut.checkConclusion, "success");
    assert.equal(observeOut.reviewEvent, "COMMENT");
    assert.equal(observeOut.counts.P1, 1);
    const savedObserveMetrics = JSON.parse(readFileSync(observeOut.metricsPath, "utf8"));
    assert.equal(savedObserveMetrics.counts.P1, 1);
    assert.match(readFileSync(observeSummary, "utf8"), /AI Code Review Summary \(observe\)/);

    const enforceSummary = join(root, "enforce-summary.md");
    const enforceMetricsDir = join(root, "enforce-metrics");
    const enforceRes = runCli({
      args: ["--dry-run", "--mock-pi-output", mockFile],
      env: {
        BASE_SHA: baseSha,
        HEAD_SHA: headSha,
        PR_WORKDIR: repoDir,
        TRUSTED_BASE_DIR: repoDir,
        PR_NUMBER: "42",
        REVIEW_ENFORCE_MODE: "enforce",
        METRICS_DIR: enforceMetricsDir,
        GITHUB_STEP_SUMMARY: enforceSummary,
      },
    });
    assert.equal(enforceRes.status, 1, enforceRes.stderr);
    const enforceOut = JSON.parse(enforceRes.stdout);
    assert.equal(enforceOut.checkConclusion, "failure");
    assert.equal(enforceOut.reviewEvent, "REQUEST_CHANGES");
    assert.match(readFileSync(enforceSummary, "utf8"), /AI Code Review Summary \(enforce\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("run-review --dry-run --mock-pi-output routes multi-turn error and schema-invalid JSON into handleReviewError", () => {
  const { root, repoDir, baseSha, headSha } = createTempGitRepo();
  try {
    const err429File = join(root, "err429.jsonl");
    writeFileSync(
      err429File,
      [
        { type: "turn_start" },
        {
          type: "message_end",
          message: {
            role: "assistant",
            stopReason: "toolUse",
            content: [
              { type: "text", text: 'Checking package.json {"type":"module"}...' },
              { type: "toolCall", id: "tc1", name: "read", arguments: { path: "package.json" } },
            ],
          },
        },
        { type: "turn_start" },
        {
          type: "message_end",
          message: {
            role: "assistant",
            stopReason: "error",
            errorMessage: "429 Too Many Requests",
            content: [],
          },
        },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n"),
      "utf8",
    );

    const invalidPayloadFile = join(root, "invalid-schema.jsonl");
    writeFileSync(
      invalidPayloadFile,
      `${JSON.stringify({
        type: "message_end",
        message: {
          role: "assistant",
          stopReason: "stop",
          content: [{ type: "text", text: '{"type":"module"}' }],
        },
      })}\n`,
      "utf8",
    );

    for (const [label, filePath] of [
      ["err429", err429File],
      ["invalid-schema", invalidPayloadFile],
    ]) {
      const obsSummary = join(root, `${label}-obs-summary.md`);
      const obsRes = runCli({
        args: ["--dry-run", "--mock-pi-output", filePath],
        env: {
          BASE_SHA: baseSha,
          HEAD_SHA: headSha,
          PR_WORKDIR: repoDir,
          TRUSTED_BASE_DIR: repoDir,
          PR_NUMBER: "77",
          REVIEW_ENFORCE_MODE: "observe",
          METRICS_DIR: join(root, `${label}-obs-metrics`),
          GITHUB_STEP_SUMMARY: obsSummary,
        },
      });
      assert.equal(obsRes.status, 0, `${label} observe failed: ${obsRes.stderr}`);
      assert.match(obsRes.stderr, /::warning::AI Code Review error \(observe\)/);
      const obsOut = JSON.parse(obsRes.stdout);
      assert.equal(obsOut.reviewEvent, null);
      assert.equal(obsOut.counts, null);
      assert.match(readFileSync(obsSummary, "utf8"), /AI Code Review Error \(observe\)/);

      const enfRes = runCli({
        args: ["--dry-run", "--mock-pi-output", filePath],
        env: {
          BASE_SHA: baseSha,
          HEAD_SHA: headSha,
          PR_WORKDIR: repoDir,
          TRUSTED_BASE_DIR: repoDir,
          PR_NUMBER: "77",
          REVIEW_ENFORCE_MODE: "enforce",
          METRICS_DIR: join(root, `${label}-enf-metrics`),
          GITHUB_STEP_SUMMARY: join(root, `${label}-enf-summary.md`),
        },
      });
      assert.equal(enfRes.status, 1, `${label} enforce should fail`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("run-review routes GitHub API failures in fetchPriorBotThreads, submitGitHubReview, and check-runs through non-blocking observe fallback", () => {
  const { root, repoDir, baseSha, headSha } = createTempGitRepo();
  try {
    const binDir = join(root, "fake-bin");
    mkdirSync(binDir, { recursive: true });
    const ghLogFile = join(root, "gh-calls.log");
    createExecutable(
      binDir,
      "gh",
      `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, "utf8");
fs.appendFileSync(process.env.GH_LOG_FILE, JSON.stringify({ args, stdin }) + "\\n");
const mode = process.env.FAKE_GH_MODE || "";
const joined = args.join(" ");
if (joined.includes("graphql")) {
  if (mode === "fail_graphql") {
    console.error("HTTP 503 Service Unavailable");
    process.exit(1);
  }
  console.log(JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } }));
  process.exit(0);
}
if (joined.includes("/reviews")) {
  if (mode === "fail_review" || mode === "fail_review_and_check") {
    console.error("HTTP 502 Bad Gateway");
    process.exit(1);
  }
  console.log("{}");
  process.exit(0);
}
if (joined.includes("/check-runs")) {
  if (mode === "fail_review_and_check") {
    console.error("HTTP 502 Bad Gateway");
    process.exit(1);
  }
  console.log("{}");
  process.exit(0);
}
console.log("{}");
`,
    );

    const validOkFile = join(root, "valid-ok.jsonl");
    writeFileSync(
      validOkFile,
      `${JSON.stringify({
        type: "message_end",
        message: {
          role: "assistant",
          stopReason: "stop",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                verdict: "approve",
                summaryZh: "无阻塞缺陷。",
                findings: [],
                priorThreads: [],
              }),
            },
          ],
        },
      })}\n`,
      "utf8",
    );

    const baseEnv = {
      PATH: `${binDir}:${process.env.PATH}`,
      GH_LOG_FILE: ghLogFile,
      GITHUB_REPOSITORY: "dream-num/officelab",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_RUN_ID: "999",
      BASE_SHA: baseSha,
      HEAD_SHA: headSha,
      PR_WORKDIR: repoDir,
      TRUSTED_BASE_DIR: repoDir,
      PR_NUMBER: "752",
    };

    for (const ghMode of ["fail_graphql", "fail_review", "fail_review_and_check"]) {
      const summaryFile = join(root, `${ghMode}-summary.md`);
      const ghOutFile = join(root, `${ghMode}-gh-output.txt`);
      const res = runCli({
        args: ["--mock-pi-output", validOkFile],
        env: {
          ...baseEnv,
          FAKE_GH_MODE: ghMode,
          REVIEW_ENFORCE_MODE: "observe",
          METRICS_DIR: join(root, `${ghMode}-metrics`),
          GITHUB_STEP_SUMMARY: summaryFile,
          GITHUB_OUTPUT: ghOutFile,
        },
      });
      assert.equal(res.status, 0, `${ghMode} should stay non-blocking in observe: ${res.stderr}`);
      const out = JSON.parse(res.stdout);
      assert.equal(out.checkConclusion, "success");
      const savedMetrics = JSON.parse(readFileSync(out.metricsPath, "utf8"));
      assert.match(savedMetrics.error, /GitHub API error/);
      assert.match(readFileSync(summaryFile, "utf8"), /AI Code Review Error \(observe\)/);
      if (ghMode !== "fail_review_and_check") {
        assert.equal(out.checkRunResult.published, true);
        assert.match(readFileSync(ghOutFile, "utf8"), /check_published=true/);
      } else {
        assert.equal(out.checkRunResult.published, false);
      }
    }

    const enforceCommentRes = runCli({
      args: ["--mock-pi-output", validOkFile],
      env: {
        ...baseEnv,
        FAKE_GH_MODE: "fail_graphql",
        EVENT_NAME: "issue_comment",
        REVIEW_ENFORCE_MODE: "enforce",
        METRICS_DIR: join(root, "enf-comment-metrics"),
        GITHUB_STEP_SUMMARY: join(root, "enf-comment-summary.md"),
      },
    });
    assert.equal(
      enforceCommentRes.status,
      0,
      "issue_comment should exit 0 once failure check run is published on PR headSha",
    );
    const enforceCommentOut = JSON.parse(enforceCommentRes.stdout);
    assert.equal(enforceCommentOut.checkConclusion, "failure");
    assert.equal(enforceCommentOut.checkRunResult.published, true);

    const enforcePrRes = runCli({
      args: ["--mock-pi-output", validOkFile],
      env: {
        ...baseEnv,
        FAKE_GH_MODE: "fail_graphql",
        EVENT_NAME: "pull_request",
        REVIEW_ENFORCE_MODE: "enforce",
        METRICS_DIR: join(root, "enf-pr-metrics"),
        GITHUB_STEP_SUMMARY: join(root, "enf-pr-summary.md"),
      },
    });
    assert.equal(
      enforcePrRes.status,
      1,
      "pull_request enforce should exit 1 on GitHub API failure",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("run-review decodes non-ASCII and spaced paths via git -z so nested AGENTS.md is included in the prompt", () => {
  const root = mkdtempSync(join(tmpdir(), "officelab-run-review-nonascii-"));
  try {
    const binDir = join(root, "fake-pi-bin");
    mkdirSync(binDir, { recursive: true });
    const capturedPromptPath = join(root, "captured-prompt.txt");
    createExecutable(
      binDir,
      "pi",
      `#!${process.execPath}
const fs = require("node:fs");
if (process.env.GH_TOKEN) {
  console.error("GH_TOKEN leaked into Pi process");
  process.exit(2);
}
const prompt = fs.readFileSync(0, "utf8");
fs.writeFileSync(${JSON.stringify(capturedPromptPath)}, prompt, "utf8");
console.log(JSON.stringify({
  type: "message_end",
  message: {
    role: "assistant",
    stopReason: "stop",
    content: [{ type: "text", text: JSON.stringify({ verdict: "approve", summaryZh: "ok", findings: [], priorThreads: [] }) }]
  }
}));
`,
    );

    const nonAsciiOnlyRepo = mkdtempSync(join(root, "non-ascii-repo-"));
    const git = (...args) =>
      execFileSync("git", ["-C", nonAsciiOnlyRepo, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test Bot");
    writeTextFile(nonAsciiOnlyRepo, "CODE_REVIEW.md", "# Contract\n");
    writeTextFile(nonAsciiOnlyRepo, "AGENTS.md", "# Root\n");
    writeTextFile(nonAsciiOnlyRepo, "apps/workspace/AGENTS.md", "# Workspace Nested Agents\n");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    const bSha = git("rev-parse", "HEAD");
    writeTextFile(nonAsciiOnlyRepo, "apps/workspace/功能 目录/文件.ts", "export const v = 1;\n");
    git("add", ".");
    git("commit", "-q", "-m", "add non-ascii file");
    const hSha = git("rev-parse", "HEAD");

    const res = runCli({
      args: ["--dry-run"],
      env: {
        PATH: `${binDir}:${process.env.PATH}`,
        GH_TOKEN: "secret-should-not-leak",
        BASE_SHA: bSha,
        HEAD_SHA: hSha,
        PR_WORKDIR: nonAsciiOnlyRepo,
        TRUSTED_BASE_DIR: nonAsciiOnlyRepo,
        REVIEW_LLM_API_KEY: "test-key",
        REVIEW_LLM_BASE_URL: "https://mock.invalid/v1",
        REVIEW_LLM_MODEL: "test-model",
        REVIEW_ENFORCE_MODE: "observe",
        METRICS_DIR: join(root, "non-ascii-metrics"),
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const prompt = readFileSync(capturedPromptPath, "utf8");
    assert.ok(prompt.includes("## apps/workspace/AGENTS.md"));
    assert.ok(prompt.includes("apps/workspace/功能 目录/文件.ts"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
