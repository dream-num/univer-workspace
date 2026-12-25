import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DOCS_ONLY_PATTERNS, classifyDocsOnly, isL0PureDocs } from "./ci-docs-only.mjs";

const script = fileURLToPath(new URL("./ci-docs-only.mjs", import.meta.url));

function createGitRepo(initialFiles, changedFiles) {
  const dir = mkdtempSync(join(tmpdir(), "ci-docs-only-"));
  const writeFiles = (entries) => {
    for (const [file, content] of Object.entries(entries)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), content);
    }
  };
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

  git("init", "-q");
  writeFiles(initialFiles);
  git("add", ".");
  git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD");

  writeFiles(changedFiles);
  git("add", ".");
  git("commit", "-q", "-m", "change");
  const headSha = git("rev-parse", "HEAD");
  return { dir, baseSha, headSha };
}

test("DOCS_ONLY_PATTERNS includes existing ci.yml docs-only paths plus CODE_REVIEW.md", () => {
  for (const expected of [
    "**/AGENTS.md",
    "README.md",
    "README.zh-CN.md",
    "DREAMNUM.md",
    "docs/**",
    "apps/workspace/.env.example",
    "apps/workspace/*.md",
    "apps/workspace/docs/**",
    "apps/agent/desktop/docs/**",
    "tasks/**",
    "CODE_REVIEW.md",
  ]) {
    assert.ok(DOCS_ONLY_PATTERNS.includes(expected), `missing ${expected}`);
  }
});

test("classifyDocsOnly fails closed on empty file list", () => {
  assert.deepEqual(classifyDocsOnly([]), {
    docsOnly: false,
    matchedFiles: [],
    nonDocFiles: [],
  });
});

test("classifyDocsOnly matches all docs-only paths including governance docs and env example", () => {
  const files = [
    "AGENTS.md",
    "apps/workspace/AGENTS.md",
    "apps/workspace/web/src/features/agents/AGENTS.md",
    "CODE_REVIEW.md",
    "README.md",
    "README.zh-CN.md",
    "DREAMNUM.md",
    "docs/releases/cli.md",
    "apps/workspace/.env.example",
    "apps/workspace/PRODUCT.md",
    "apps/workspace/docs/data-model.md",
    "apps/agent/desktop/docs/guide.md",
    "tasks/backlog.md",
  ];
  assert.deepEqual(classifyDocsOnly(files), {
    docsOnly: true,
    matchedFiles: files,
    nonDocFiles: [],
  });
});

test("classifyDocsOnly returns false when any non-doc file is present", () => {
  const result = classifyDocsOnly([
    "README.md",
    "apps/workspace/sub/notes.md",
    "scripts/pr-guard.mjs",
  ]);
  assert.equal(result.docsOnly, false);
  assert.deepEqual(result.matchedFiles, ["README.md"]);
  assert.deepEqual(result.nonDocFiles, ["apps/workspace/sub/notes.md", "scripts/pr-guard.mjs"]);
});

test("isL0PureDocs allows pure documentation and excludes governance docs and env example", () => {
  assert.equal(isL0PureDocs([]), false);
  assert.equal(
    isL0PureDocs([
      "README.md",
      "README.zh-CN.md",
      "docs/guide.md",
      "apps/workspace/README.md",
      "apps/workspace/docs/adr/001.md",
      "apps/agent/desktop/docs/setup.md",
      "tasks/plan.md",
    ]),
    true,
  );

  for (const excluded of [
    "AGENTS.md",
    "apps/workspace/AGENTS.md",
    "docs/AGENTS.md",
    "CODE_REVIEW.md",
    "DREAMNUM.md",
    "apps/workspace/.env.example",
    "apps/workspace/src/index.ts",
  ]) {
    assert.equal(isL0PureDocs([excluded]), false, `${excluded} must not qualify as L0`);
    assert.equal(
      isL0PureDocs(["README.md", excluded]),
      false,
      `mixed PR with ${excluded} must not qualify as L0`,
    );
  }
});

test("CLI classifies real git commits and writes docs_only to GITHUB_OUTPUT", () => {
  const repo = createGitRepo(
    { "README.md": "v1\n", "src/app.ts": "export const x = 1;\n" },
    { "README.md": "v2\n", "CODE_REVIEW.md": "# Review\n" },
  );
  const outputFile = join(repo.dir, "github-output.txt");
  try {
    const result = spawnSync(
      process.execPath,
      [script, "--base", repo.baseSha, "--head", repo.headSha, "--cwd", repo.dir],
      {
        encoding: "utf8",
        env: { ...process.env, GITHUB_OUTPUT: outputFile },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.docsOnly, true);
    assert.equal(parsed.l0PureDocs, false);
    assert.equal(readFileSync(outputFile, "utf8"), "docs_only=true\n");
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("CLI fails closed on all-zero base SHA and supports --files JSON", () => {
  const zeroSha = "0000000000000000000000000000000000000000";
  const failedClosed = spawnSync(process.execPath, [script, "--base", zeroSha, "--head", "HEAD"], {
    encoding: "utf8",
  });
  assert.equal(failedClosed.status, 0, failedClosed.stderr);
  assert.equal(JSON.parse(failedClosed.stdout).docsOnly, false);

  const fromJson = spawnSync(
    process.execPath,
    [script, "--files", JSON.stringify(["docs/a.md", "README.md"])],
    { encoding: "utf8" },
  );
  assert.equal(fromJson.status, 0, fromJson.stderr);
  const jsonReport = JSON.parse(fromJson.stdout);
  assert.equal(jsonReport.docsOnly, true);
  assert.equal(jsonReport.l0PureDocs, true);
});
