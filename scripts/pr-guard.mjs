import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { globToRegExp, isL0PureDocs, normalizeRepoPath } from "./ci-docs-only.mjs";

export const IGNORED_LOC_PATTERNS = Object.freeze([
  "pnpm-lock.yaml",
  "**/pnpm-lock.yaml",
  "**/*.snap",
  "**/dist/**",
  "**/generated/**",
]);

export const SIZE_BUCKETS = Object.freeze([
  { maxLoc: 200, label: "size:S" },
  { maxLoc: 500, label: "size:M" },
  { maxLoc: 1000, label: "size:L" },
  { maxLoc: Number.POSITIVE_INFINITY, label: "size:XL" },
]);

export const CRITICAL_PATH_RULES = Object.freeze([
  { pattern: ".github/**", reason: "CI and repository automation" },
  { pattern: ".agents/**", reason: "Shared review and verification skills" },
  { pattern: ".claude/**", reason: "Agent skill symlinks" },
  { pattern: "CODEOWNERS", reason: "Code ownership rules" },
  { pattern: "**/CODEOWNERS", reason: "Code ownership rules" },
  { pattern: "CODE_REVIEW.md", reason: "Shared code review contract" },
  { pattern: "AGENTS.md", reason: "Root agent instructions" },
  { pattern: "**/AGENTS.md", reason: "Nested agent instructions" },
  { pattern: "scripts/verify.mjs", reason: "CI verification orchestrator" },
  { pattern: "scripts/pr-guard.mjs", reason: "Deterministic PR guard" },
  { pattern: "scripts/ci-docs-only.mjs", reason: "CI docs-only filter" },
  { pattern: "scripts/ai-review/**", reason: "AI code review runner" },
  { pattern: "scripts/check-agents-md.mjs", reason: "AGENTS.md validator" },
  { pattern: "scripts/update-sdk-dependencies.mjs", reason: "SDK dependency lock script" },
  { pattern: "scripts/update-univer-license.mjs", reason: "Univer license rotation script" },
  { pattern: "**/migrations/**", reason: "Database migration directory" },
  { pattern: "**/*migration*", caseInsensitive: true, reason: "Database migration file" },
  {
    pattern: "apps/workspace/server/src/db/**",
    reason: "Product database schema and initialization",
  },
  { pattern: "**/license.ts", reason: "Generated runtime license file" },
  { pattern: "pnpm-workspace.yaml", reason: "Workspace dependency graph" },
  { pattern: "tsconfig.base.json", reason: "Shared TypeScript configuration" },
]);

export const TEST_FILE_PATTERNS = Object.freeze(["**/*.test.*", "**/*.spec.*"]);

export const TEST_WEAKENING_RULES = Object.freeze([
  { code: "test_skip_added", regex: /\.skip\s*\(/, message: "Added skipped test (.skip)." },
  { code: "test_only_added", regex: /\.only\s*\(/, message: "Added focused test (.only)." },
  { code: "test_fixme_added", regex: /\btest\.fixme\s*\(/, message: "Added test.fixme() marker." },
  { code: "test_ts_ignore_added", regex: /@ts-ignore\b/, message: "Added @ts-ignore in a test." },
  {
    code: "test_ts_expect_error_added",
    regex: /@ts-expect-error\b/,
    message: "Added @ts-expect-error in a test.",
  },
  {
    code: "test_eslint_disable_added",
    regex: /\beslint-disable\b/,
    message: "Added eslint-disable in a test.",
  },
]);

export const REACT18_CONTAMINATION_RULE = Object.freeze({
  code: "react18_contamination",
  includePatterns: Object.freeze(["apps/workspace/web/**", "apps/workspace/package.json"]),
  excludePatterns: Object.freeze(["**/*.md"]),
  regex: /@deepseek-ai\/[A-Za-z0-9._-]*/,
  message:
    "React 18 DSH dependency or import (@deepseek-ai/*) is forbidden in React 19 Workspace Browser.",
});

const ASSERTION_CALL_REGEX = /\b(?:expect\s*\(|assert(?:\.[A-Za-z_$][\w$]*)?\s*\()/g;
const NET_ASSERTION_LOSS_THRESHOLD = 2;
const READING_GUIDE_MIN_LOC = 500;
const SIZE_XL_MIN_LOC = 1000;

const IGNORED_LOC_REGEXES = IGNORED_LOC_PATTERNS.map((pattern) => globToRegExp(pattern));
const TEST_FILE_REGEXES = TEST_FILE_PATTERNS.map((pattern) => globToRegExp(pattern));
const CRITICAL_PATH_COMPILED = CRITICAL_PATH_RULES.map((rule) => ({
  ...rule,
  regex: globToRegExp(rule.pattern, { caseInsensitive: Boolean(rule.caseInsensitive) }),
}));
const REACT18_INCLUDE_REGEXES = REACT18_CONTAMINATION_RULE.includePatterns.map((pattern) =>
  globToRegExp(pattern),
);
const REACT18_EXCLUDE_REGEXES = REACT18_CONTAMINATION_RULE.excludePatterns.map((pattern) =>
  globToRegExp(pattern),
);

function matchesAny(filePath, regexes) {
  return regexes.some((regex) => regex.test(filePath));
}

function unquoteGitPath(rawPath) {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) {
    return normalizeRepoPath(trimmed);
  }
  const inner = trimmed.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== "\\" || i + 1 >= inner.length) {
      bytes.push(...Buffer.from(ch, "utf8"));
      continue;
    }
    const next = inner[++i];
    if (next >= "0" && next <= "7") {
      let octal = next;
      for (let j = 0; j < 2 && i + 1 < inner.length; j++) {
        const digit = inner[i + 1];
        if (digit >= "0" && digit <= "7") {
          octal += digit;
          i++;
        } else {
          break;
        }
      }
      bytes.push(Number.parseInt(octal, 8));
    } else if (next === "n") {
      bytes.push(0x0a);
    } else if (next === "r") {
      bytes.push(0x0d);
    } else if (next === "t") {
      bytes.push(0x09);
    } else if (next === '"' || next === "\\") {
      bytes.push(next.charCodeAt(0));
    } else {
      bytes.push(...Buffer.from(next, "utf8"));
    }
  }
  return normalizeRepoPath(Buffer.from(bytes).toString("utf8"));
}

function stripDiffPrefix(rawPath, prefix) {
  const unquoted = unquoteGitPath(rawPath);
  return unquoted.startsWith(prefix) ? unquoted.slice(prefix.length) : unquoted;
}

function parseDiffGitFallbackPaths(headerLine) {
  const rest = headerLine.slice("diff --git ".length);
  const quoted = rest.match(/^"a\/((?:[^"\\]|\\.)*)"\s+"b\/((?:[^"\\]|\\.)*)"$/);
  if (quoted) {
    return {
      oldPath: unquoteGitPath(`"${quoted[1]}"`),
      newPath: unquoteGitPath(`"${quoted[2]}"`),
    };
  }
  const simple = rest.match(/^a\/(.+?)\s+b\/(.+)$/);
  if (simple) {
    return {
      oldPath: normalizeRepoPath(simple[1]),
      newPath: normalizeRepoPath(simple[2]),
    };
  }
  return { oldPath: "", newPath: "" };
}

export function parseUnifiedDiff(diffText) {
  if (!diffText) return [];
  const entries = [];
  let current = null;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;

  for (const line of String(diffText).replaceAll("\r\n", "\n").split("\n")) {
    if (line.startsWith("diff --git ")) {
      const { oldPath, newPath } = parseDiffGitFallbackPaths(line);
      current = {
        path: newPath || oldPath,
        oldPath,
        deleted: false,
        binary: false,
        addedLines: [],
        deletedLines: [],
      };
      entries.push(current);
      inHunk = false;
      continue;
    }
    if (!current) continue;

    if (line.startsWith("@@ ")) {
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
        inHunk = true;
      }
      continue;
    }

    if (!inHunk) {
      if (line.startsWith("deleted file mode ")) {
        current.deleted = true;
      } else if (line.startsWith("Binary files ") || line === "GIT binary patch") {
        current.binary = true;
      } else if (line.startsWith("rename from ")) {
        current.oldPath = unquoteGitPath(line.slice("rename from ".length));
      } else if (line.startsWith("rename to ")) {
        current.path = unquoteGitPath(line.slice("rename to ".length));
      } else if (line.startsWith("--- ")) {
        const target = line.slice(4);
        if (target !== "/dev/null") {
          current.oldPath = stripDiffPrefix(target, "a/");
        }
      } else if (line.startsWith("+++ ")) {
        const target = line.slice(4);
        if (target === "/dev/null") {
          current.deleted = true;
          if (current.oldPath) current.path = current.oldPath;
        } else {
          current.path = stripDiffPrefix(target, "b/");
        }
      }
      continue;
    }

    if (line.startsWith("+")) {
      current.addedLines.push({ line: newLine++, text: line.slice(1) });
    } else if (line.startsWith("-")) {
      current.deletedLines.push({ line: oldLine++, text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      oldLine++;
      newLine++;
    }
  }

  return entries;
}

function updateCodeFenceState(activeFence, trimmedLine) {
  if (!activeFence) {
    const openMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmedLine);
    if (!openMatch) return null;
    const marker = openMatch[1];
    const info = openMatch[2];
    if (marker[0] === "`" && info.includes("`")) return null;
    return { char: marker[0], length: marker.length };
  }
  const closeRegex = new RegExp(`^${activeFence.char}{${activeFence.length},}\\s*$`);
  return closeRegex.test(trimmedLine) ? null : activeFence;
}

function extractMarkdownSection(markdown, headingPrefix) {
  if (!markdown) return null;
  const lines = String(markdown).replaceAll("\r\n", "\n").split("\n");
  const escaped = headingPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headingRegex = new RegExp(`^##\\s+${escaped}(?:\\s|\\(|$)`, "i");
  let startIndex = -1;
  let activeFence = null;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const nextFence = updateCodeFenceState(activeFence, trimmed);
    if (nextFence !== activeFence) {
      activeFence = nextFence;
      continue;
    }
    if (!activeFence && headingRegex.test(trimmed)) {
      startIndex = i + 1;
      break;
    }
  }
  if (startIndex === -1) return null;
  const bodyLines = [];
  activeFence = null;
  for (let i = startIndex; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const nextFence = updateCodeFenceState(activeFence, trimmed);
    if (nextFence !== activeFence) {
      activeFence = nextFence;
      bodyLines.push(lines[i]);
      continue;
    }
    if (!activeFence && /^#{1,2}\s+/.test(trimmed)) break;
    bodyLines.push(lines[i]);
  }
  return bodyLines
    .join("\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
}

function countAssertionCalls(lines) {
  let count = 0;
  for (const entry of lines) {
    const matches = entry.text.match(ASSERTION_CALL_REGEX);
    if (matches) count += matches.length;
  }
  return count;
}

function resolveSizeLabel(effectiveLoc) {
  return SIZE_BUCKETS.find((bucket) => effectiveLoc <= bucket.maxLoc).label;
}

function isReact18CheckedPath(filePath) {
  return (
    matchesAny(filePath, REACT18_INCLUDE_REGEXES) && !matchesAny(filePath, REACT18_EXCLUDE_REGEXES)
  );
}

export function evaluatePrGuard({ files = [], diffText = "", prBody = "" } = {}) {
  const diffEntries = parseUnifiedDiff(diffText);
  const allFileSet = new Set();
  for (const file of files ?? []) {
    const normalized = normalizeRepoPath(file);
    if (normalized) allFileSet.add(normalized);
  }
  for (const entry of diffEntries) {
    if (entry.path) allFileSet.add(entry.path);
  }
  const allFiles = [...allFileSet];

  let effectiveLoc = 0;
  const triggers = new Set();
  const blockingViolations = [];
  const warnings = [];

  for (const file of allFiles) {
    if (isL0PureDocs([file])) continue;
    if (CRITICAL_PATH_COMPILED.some((rule) => rule.regex.test(file))) {
      triggers.add("critical_path");
    }
  }

  for (const entry of diffEntries) {
    if (!matchesAny(entry.path, IGNORED_LOC_REGEXES)) {
      effectiveLoc += entry.addedLines.length + entry.deletedLines.length;
    }

    if (isReact18CheckedPath(entry.path)) {
      for (const added of entry.addedLines) {
        if (REACT18_CONTAMINATION_RULE.regex.test(added.text)) {
          triggers.add("react18_contamination");
          blockingViolations.push({
            code: REACT18_CONTAMINATION_RULE.code,
            path: entry.path,
            line: added.line,
            message: REACT18_CONTAMINATION_RULE.message,
          });
        }
      }
    }

    if (!matchesAny(entry.path, TEST_FILE_REGEXES)) continue;

    if (entry.deleted) {
      triggers.add("test_weakened");
      warnings.push({
        code: "test_file_deleted",
        path: entry.path,
        message: `Deleted test file ${entry.path}. Justify test removal explicitly.`,
      });
      continue;
    }

    for (const added of entry.addedLines) {
      for (const rule of TEST_WEAKENING_RULES) {
        if (rule.regex.test(added.text)) {
          triggers.add("test_weakened");
          warnings.push({
            code: rule.code,
            path: entry.path,
            message: `${rule.message} (line ${added.line})`,
          });
        }
      }
    }

    const deletedExpects = countAssertionCalls(entry.deletedLines);
    const addedExpects = countAssertionCalls(entry.addedLines);
    if (deletedExpects - addedExpects >= NET_ASSERTION_LOSS_THRESHOLD) {
      triggers.add("test_weakened");
      warnings.push({
        code: "test_assertion_loss",
        path: entry.path,
        message: `Net test assertion loss of ${deletedExpects - addedExpects} (deleted ${deletedExpects}, added ${addedExpects}).`,
      });
    }
  }

  const sizeLabel = resolveSizeLabel(effectiveLoc);
  if (effectiveLoc > SIZE_XL_MIN_LOC) {
    triggers.add("size_xl");
  }

  if (effectiveLoc > READING_GUIDE_MIN_LOC) {
    const readingGuide = extractMarkdownSection(prBody, "Reading Guide");
    if (!readingGuide) {
      warnings.push({
        code: "missing_reading_guide",
        path: null,
        message: `Effective diff is ${effectiveLoc} LOC (> ${READING_GUIDE_MIN_LOC}). Add non-comment notes under "## Reading Guide".`,
      });
    }
  }

  if (typeof prBody === "string" && prBody.trim().length > 0) {
    const evidence = extractMarkdownSection(prBody, "Verification Evidence");
    const hasCheckedBox = Boolean(evidence && /^\s*[-*]\s+\[[xX]\]/m.test(evidence));
    if (!hasCheckedBox) {
      warnings.push({
        code: "missing_verification_evidence",
        path: null,
        message: 'Check at least one completed item under "## Verification Evidence".',
      });
    }
  }

  let riskTier;
  if (triggers.size > 0 || blockingViolations.length > 0) {
    riskTier = "L2";
  } else if (isL0PureDocs(allFiles)) {
    riskTier = "L0";
  } else {
    riskTier = "L1";
  }

  const labelsToAdd = [sizeLabel];
  const labelsToRemove = SIZE_BUCKETS.map((bucket) => bucket.label).filter(
    (label) => label !== sizeLabel,
  );

  if (riskTier === "L2") {
    labelsToAdd.push("risk:high");
  } else {
    labelsToRemove.push("risk:high");
  }

  if (triggers.has("test_weakened")) {
    labelsToAdd.push("risk:test-weakened");
  } else {
    labelsToRemove.push("risk:test-weakened");
  }

  return {
    schemaVersion: 1,
    riskTier,
    effectiveLoc,
    sizeLabel,
    labelsToAdd,
    labelsToRemove,
    blockingViolations,
    warnings,
    triggers: [...triggers],
  };
}

export function renderPrGuardSummary(report) {
  const lines = [
    "## PR Guard Report",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Risk tier | \`${report.riskTier}\` |`,
    `| Effective LOC | \`${report.effectiveLoc}\` |`,
    `| Size label | \`${report.sizeLabel}\` |`,
    `| Triggers | ${report.triggers.length ? report.triggers.map((t) => `\`${t}\``).join(", ") : "none"} |`,
    `| Blocking violations | \`${report.blockingViolations.length}\` |`,
    `| Warnings | \`${report.warnings.length}\` |`,
    "",
  ];

  if (report.blockingViolations.length > 0) {
    lines.push("### Blocking violations", "");
    for (const item of report.blockingViolations) {
      const location = item.line === null ? item.path : `${item.path}:${item.line}`;
      lines.push(`- [\`${item.code}\`] \`${location}\`: ${item.message}`);
    }
    lines.push("");
  }

  if (report.warnings.length > 0) {
    lines.push("### Warnings", "");
    for (const item of report.warnings) {
      const prefix = item.path ? `\`${item.path}\`: ` : "";
      lines.push(`- [\`${item.code}\`] ${prefix}${item.message}`);
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

export async function syncPrLabels({
  repository,
  prNumber,
  token,
  labelsToAdd,
  labelsToRemove,
  fetchImpl = fetch,
}) {
  if (!repository || !prNumber || !token) {
    return { applied: false, skippedReason: "missing_github_context" };
  }
  const baseUrl = `https://api.github.com/repos/${repository}/issues/${prNumber}/labels`;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };

  try {
    const existingRes = await fetchImpl(baseUrl, { headers });
    if (existingRes.status === 403 || !existingRes.ok) {
      return { applied: false, skippedReason: `list_labels_http_${existingRes.status}` };
    }
    const existing = new Set((await existingRes.json()).map((label) => label.name));
    const missing = labelsToAdd.filter((label) => !existing.has(label));
    const stale = labelsToRemove.filter((label) => existing.has(label));

    if (missing.length > 0) {
      const addRes = await fetchImpl(baseUrl, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ labels: missing }),
      });
      if (addRes.status === 403 || !addRes.ok) {
        return { applied: false, skippedReason: `add_labels_http_${addRes.status}` };
      }
    }

    for (const label of stale) {
      const delRes = await fetchImpl(`${baseUrl}/${encodeURIComponent(label)}`, {
        method: "DELETE",
        headers,
      });
      if (delRes.status === 403) {
        return { applied: false, skippedReason: "delete_label_http_403" };
      }
    }

    return { applied: true, added: missing, removed: stale };
  } catch (error) {
    return { applied: false, skippedReason: `network_error:${error.message}` };
  }
}

function parseCliArgs(argv) {
  const options = {
    base: process.env.BASE_SHA || "",
    head: process.env.HEAD_SHA || "HEAD",
    cwd: process.cwd(),
    prBodyFile: null,
    applyLabels: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base" && argv[i + 1] !== undefined) {
      options.base = argv[++i];
    } else if (arg === "--head" && argv[i + 1] !== undefined) {
      options.head = argv[++i];
    } else if (arg === "--cwd" && argv[i + 1] !== undefined) {
      options.cwd = argv[++i];
    } else if (arg === "--pr-body-file" && argv[i + 1] !== undefined) {
      options.prBodyFile = argv[++i];
    } else if (arg === "--apply-labels") {
      options.applyLabels = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

async function runCli() {
  const options = parseCliArgs(process.argv.slice(2));
  if (!options.base || options.base.startsWith("-") || options.head.startsWith("-")) {
    throw new Error("Missing or unsafe --base/--head ref (or BASE_SHA environment variable)");
  }
  const range = `${options.base}...${options.head}`;
  const files = execFileSync(
    "git",
    ["-c", "core.quotepath=false", "diff", "--name-only", "-z", "--end-of-options", range, "--"],
    {
      cwd: options.cwd,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  )
    .split("\0")
    .filter(Boolean);
  const diffText = execFileSync(
    "git",
    [
      "-c",
      "core.quotepath=false",
      "diff",
      "--unified=0",
      "--no-color",
      "--end-of-options",
      range,
      "--",
    ],
    {
      cwd: options.cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const prBody = options.prBodyFile
    ? readFileSync(options.prBodyFile, "utf8")
    : (process.env.PR_BODY ?? "");

  const report = evaluatePrGuard({ files, diffText, prBody });

  if (options.applyLabels) {
    const labelResult = await syncPrLabels({
      repository: process.env.GITHUB_REPOSITORY,
      prNumber: process.env.PR_NUMBER,
      token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
      labelsToAdd: report.labelsToAdd,
      labelsToRemove: report.labelsToRemove,
    });
    if (!labelResult.applied) {
      console.error(`Skipped label sync: ${labelResult.skippedReason}`);
    }
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderPrGuardSummary(report), "utf8");
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `risk_tier=${report.riskTier}\nsize_label=${report.sizeLabel}\nblocking_count=${report.blockingViolations.length}\n`,
      "utf8",
    );
  }

  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.blockingViolations.length > 0 ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
