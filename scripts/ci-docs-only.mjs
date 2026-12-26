import { execFileSync } from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const DOCS_ONLY_PATTERNS = Object.freeze([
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
]);

export const L0_PURE_DOCS_PATTERNS = Object.freeze([
  "docs/**",
  "README.md",
  "README.zh-CN.md",
  "apps/workspace/*.md",
  "apps/workspace/docs/**",
  "apps/agent/desktop/docs/**",
  "tasks/**",
]);

export const L0_EXCLUDED_PATTERNS = Object.freeze([
  "**/AGENTS.md",
  "CODE_REVIEW.md",
  "DREAMNUM.md",
]);

export function normalizeRepoPath(filePath) {
  return String(filePath)
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "");
}

export function globToRegExp(pattern, { caseInsensitive = false } = {}) {
  let regex = "^";
  for (let i = 0; i < pattern.length; i++) {
    if (pattern.startsWith("**/", i)) {
      regex += "(?:.+/)?";
      i += 2;
      continue;
    }
    if (pattern.startsWith("/**/", i)) {
      regex += "/(?:.+/)?";
      i += 3;
      continue;
    }
    if (pattern.startsWith("/**", i)) {
      regex += "/.+";
      i += 2;
      continue;
    }
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        regex += ".*";
        i += 1;
      } else {
        regex += "[^/]*";
      }
    } else if (ch === "?") {
      regex += "[^/]";
    } else if ("\\^$+?.()|[]{}".includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
  }
  regex += "$";
  return new RegExp(regex, caseInsensitive ? "i" : "");
}

const DOCS_ONLY_REGEXES = DOCS_ONLY_PATTERNS.map((pattern) => globToRegExp(pattern));
const L0_PURE_DOCS_REGEXES = L0_PURE_DOCS_PATTERNS.map((pattern) => globToRegExp(pattern));
const L0_EXCLUDED_REGEXES = L0_EXCLUDED_PATTERNS.map((pattern) => globToRegExp(pattern));

function matchesAny(filePath, regexes) {
  return regexes.some((regex) => regex.test(filePath));
}

export function classifyDocsOnly(files) {
  const normalized = (files ?? []).map(normalizeRepoPath).filter(Boolean);
  if (normalized.length === 0) {
    return { docsOnly: false, matchedFiles: [], nonDocFiles: [] };
  }
  const matchedFiles = [];
  const nonDocFiles = [];
  for (const file of normalized) {
    if (matchesAny(file, DOCS_ONLY_REGEXES)) {
      matchedFiles.push(file);
    } else {
      nonDocFiles.push(file);
    }
  }
  return {
    docsOnly: nonDocFiles.length === 0,
    matchedFiles,
    nonDocFiles,
  };
}

export function isL0PureDocs(files) {
  const normalized = (files ?? []).map(normalizeRepoPath).filter(Boolean);
  if (normalized.length === 0) {
    return false;
  }
  return normalized.every(
    (file) => matchesAny(file, L0_PURE_DOCS_REGEXES) && !matchesAny(file, L0_EXCLUDED_REGEXES),
  );
}

function parseCliArgs(argv) {
  const options = {
    base: process.env.BASE_SHA || "",
    head: process.env.HEAD_SHA || "HEAD",
    cwd: process.cwd(),
    files: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base" && argv[i + 1] !== undefined) {
      options.base = argv[++i];
    } else if (arg === "--head" && argv[i + 1] !== undefined) {
      options.head = argv[++i];
    } else if (arg === "--cwd" && argv[i + 1] !== undefined) {
      options.cwd = argv[++i];
    } else if (arg === "--files" && argv[i + 1] !== undefined) {
      const value = argv[++i];
      if (value.trim().startsWith("[")) {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed)) {
          throw new Error("--files JSON input must be an array of paths");
        }
        options.files = parsed.map(String);
      } else {
        options.files ??= [];
        options.files.push(value);
        while (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) {
          options.files.push(argv[++i]);
        }
      }
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function readChangedFilesFromGit({ base, head, cwd }) {
  if (!base || /^0+$/.test(base) || base.startsWith("-") || head.startsWith("-")) {
    return { files: [], reason: "invalid_base_ref" };
  }
  try {
    const output = execFileSync(
      "git",
      ["diff", "--name-only", "-z", "--end-of-options", `${base}...${head}`, "--"],
      {
        cwd,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const files = output.split("\0").filter(Boolean);
    return { files, reason: null };
  } catch (error) {
    console.error(`git diff failed for ${base}...${head}: ${error.message}`);
    return { files: [], reason: "git_diff_failed" };
  }
}

function runCli() {
  const options = parseCliArgs(process.argv.slice(2));
  let files;
  let gitReason = null;
  if (options.files !== null) {
    files = options.files;
  } else {
    const result = readChangedFilesFromGit(options);
    files = result.files;
    gitReason = result.reason;
  }

  const classification = classifyDocsOnly(files);
  const l0PureDocs = isL0PureDocs(files);
  const reason =
    gitReason ??
    (files.length === 0
      ? "no_changed_files"
      : classification.docsOnly
        ? "all_files_docs_only"
        : "non_doc_files_present");

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `docs_only=${classification.docsOnly}\n`, "utf8");
  }

  console.log(
    JSON.stringify(
      {
        docsOnly: classification.docsOnly,
        l0PureDocs,
        fileCount: classification.matchedFiles.length + classification.nonDocFiles.length,
        matchedFiles: classification.matchedFiles,
        nonDocFiles: classification.nonDocFiles,
        reason,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
