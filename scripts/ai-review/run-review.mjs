import { execFile, spawn } from "node:child_process";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  buildCheckRunPayload,
  buildPiModelsConfig,
  buildPublishPlan,
  buildReviewPrompt,
  DEFAULT_CHECK_RUN_NAME,
  DEFAULT_MAX_DIFF_CHARS,
  evaluatePiRunFailure,
  extractPriorBotThreads,
  filterDiffForReview,
  formatCheckRunTitle,
  formatFallbackReviewBody,
  parseDiffRightLines,
  parsePiJsonl,
  parseReviewPayload,
  selectNestedAgentsPaths,
} from "./lib.mjs";

const execFileAsync = promisify(execFile);
const DEFAULT_TIMEOUT_MS = 480_000;
const SIGKILL_GRACE_MS = 5_000;

const PRIOR_THREADS_QUERY = `
query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $cursor) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          isResolved
          path
          line
          originalLine
          comments(first: 10) {
            nodes {
              body
            }
          }
        }
      }
    }
  }
}
`;

function parseCliArgs(argv) {
  const options = { dryRun: false, mockPiOutput: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--mock-pi-output") {
      const value = argv[++i];
      if (!value) throw new Error("--mock-pi-output requires a file path");
      options.mockPiOutput = value;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return options;
}

function isTruthy(value) {
  return value === "1" || value === "true" || value === "yes";
}

function assertSafeGitRef(name, value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  const trimmed = value.trim();
  if (trimmed.startsWith("-") || /[\0\r\n]/.test(trimmed)) {
    throw new Error(`Unsafe git ref in ${name}`);
  }
  return trimmed;
}

function parseConfig(env, cliArgs) {
  const dryRun = cliArgs.dryRun || isTruthy(env.DRY_RUN);
  const mockPiOutput = cliArgs.mockPiOutput;
  const mode = (env.REVIEW_ENFORCE_MODE || "observe").trim();
  if (mode !== "observe" && mode !== "enforce") {
    throw new Error(`REVIEW_ENFORCE_MODE must be "observe" or "enforce", got "${mode}"`);
  }

  const rawPrNumber = env.PR_NUMBER ? Number.parseInt(env.PR_NUMBER, 10) : null;
  if (!dryRun && (!Number.isInteger(rawPrNumber) || rawPrNumber <= 0)) {
    throw new Error("PR_NUMBER must be a positive integer");
  }
  const prNumber = Number.isInteger(rawPrNumber) && rawPrNumber > 0 ? rawPrNumber : 0;

  const baseSha = assertSafeGitRef("BASE_SHA", env.BASE_SHA);
  const headSha = assertSafeGitRef("HEAD_SHA", env.HEAD_SHA);
  const prWorkdir = resolve(env.PR_WORKDIR || process.cwd());
  const trustedBaseDir = resolve(env.TRUSTED_BASE_DIR || prWorkdir);

  const timeoutMs = env.REVIEW_TIMEOUT_MS
    ? Number.parseInt(env.REVIEW_TIMEOUT_MS, 10)
    : DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("REVIEW_TIMEOUT_MS must be a positive integer");
  }

  const apiKey = env.REVIEW_LLM_API_KEY || "";
  const baseUrl = env.REVIEW_LLM_BASE_URL || (mockPiOutput ? "https://mock.invalid/v1" : "");
  const model = env.REVIEW_LLM_MODEL || (mockPiOutput ? "mock-model" : "");
  const api = env.REVIEW_LLM_API || "openai-completions";

  if (!mockPiOutput) {
    if (!apiKey) throw new Error("Missing required environment variable: REVIEW_LLM_API_KEY");
    if (!baseUrl) throw new Error("Missing required environment variable: REVIEW_LLM_BASE_URL");
    if (!model) throw new Error("Missing required environment variable: REVIEW_LLM_MODEL");
  }

  return {
    dryRun,
    mockPiOutput,
    mode,
    prNumber,
    baseSha,
    headSha,
    prWorkdir,
    trustedBaseDir,
    apiKey,
    baseUrl,
    model,
    api,
    timeoutMs,
    metricsDir: resolve(env.METRICS_DIR || ".review-metrics"),
    githubRepository: env.GITHUB_REPOSITORY || "",
    githubServerUrl: env.GITHUB_SERVER_URL || "",
    githubRunId: env.GITHUB_RUN_ID || "",
    githubOutputPath: env.GITHUB_OUTPUT || "",
    eventName: (env.EVENT_NAME || env.GITHUB_EVENT_NAME || "").trim(),
    checkName: (env.REVIEW_CHECK_NAME || DEFAULT_CHECK_RUN_NAME).trim(),
    stepSummaryPath: env.GITHUB_STEP_SUMMARY || "",
    prMetaFile: env.PR_META_FILE || "",
    prTitle: env.PR_TITLE || "",
    prBody: env.PR_BODY || "",
    prAuthor: env.PR_AUTHOR || "",
  };
}

async function readTextIfExists(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return "";
    throw error;
  }
}

async function runCommandCapture(command, args, { cwd, env, stdinText = null } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

    child.stdin.on("error", () => {});
    if (stdinText !== null) {
      child.stdin.end(stdinText, "utf8");
    } else {
      child.stdin.end();
    }

    child.on("error", rejectPromise);
    child.on("close", (code, signal) => {
      const stdout = stdoutChunks.join("");
      const stderr = stderrChunks.join("");
      if (code === 0) {
        resolvePromise({ stdout, stderr });
      } else {
        const err = new Error(
          `${command} exited with code ${code ?? "null"}${signal ? ` (signal ${signal})` : ""}: ${stderr.trim()}`,
        );
        err.exitCode = code;
        err.stdout = stdout;
        err.stderr = stderr;
        rejectPromise(err);
      }
    });
  });
}

const EMPTY_PARSED_STREAM = Object.freeze({
  finalText: "",
  lastStopReason: null,
  hasUnrecoveredError: false,
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
  },
  assistantTurns: 0,
  toolCalls: 0,
  aborted: false,
  errors: [],
});

async function listNestedAgentsInTrustedBase(trustedBaseDir) {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", trustedBaseDir, "ls-files", "-z", "--", "**/AGENTS.md"],
      { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
    );
    return stdout
      .split("\0")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    const found = [];
    async function walk(dir) {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile() && entry.name === "AGENTS.md") {
          const rel = relative(trustedBaseDir, fullPath).replace(/\\/g, "/");
          if (rel !== "AGENTS.md") found.push(rel);
        }
      }
    }
    await walk(trustedBaseDir);
    return found;
  }
}

async function loadPrMetadata(config) {
  const meta = {
    number: config.prNumber,
    baseSha: config.baseSha,
    headSha: config.headSha,
    title: config.prTitle,
    body: config.prBody,
    author: config.prAuthor,
  };
  if (config.prMetaFile) {
    const raw = await readTextIfExists(config.prMetaFile);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.title === "string") meta.title = parsed.title;
      if (typeof parsed.body === "string") meta.body = parsed.body;
      if (typeof parsed.author === "string") meta.author = parsed.author;
      else if (typeof parsed.author?.login === "string") meta.author = parsed.author.login;
    }
  }
  return meta;
}

async function fetchPriorBotThreads(repository, prNumber) {
  const [owner, name] = repository.split("/");
  if (!owner || !name) {
    throw new Error(`Invalid GITHUB_REPOSITORY "${repository}"`);
  }

  const allNodes = [];
  let cursor = null;
  for (let page = 0; page < 20; page++) {
    const args = [
      "api",
      "graphql",
      "-f",
      `query=${PRIOR_THREADS_QUERY}`,
      "-F",
      `owner=${owner}`,
      "-F",
      `name=${name}`,
      "-F",
      `number=${prNumber}`,
    ];
    if (cursor) {
      args.push("-f", `cursor=${cursor}`);
    }
    const { stdout } = await runCommandCapture("gh", args);
    const response = JSON.parse(stdout);
    const connection = response?.data?.repository?.pullRequest?.reviewThreads;
    if (!connection) break;
    if (Array.isArray(connection.nodes)) {
      allNodes.push(...connection.nodes);
    }
    if (!connection.pageInfo?.hasNextPage || !connection.pageInfo?.endCursor) break;
    cursor = connection.pageInfo.endCursor;
  }

  return extractPriorBotThreads(allNodes);
}

function buildAllowlistedPiEnv({ tmpAgentDir, apiKey, parentEnv = process.env }) {
  const piEnv = {
    PATH: parentEnv.PATH ?? "",
    HOME: tmpAgentDir,
    TMPDIR: parentEnv.TMPDIR ?? tmpdir(),
    LANG: parentEnv.LANG ?? "C.UTF-8",
    PI_CODING_AGENT_DIR: tmpAgentDir,
    PI_OFFLINE: "1",
    PI_SKIP_VERSION_CHECK: "1",
    PI_TELEMETRY: "0",
    REVIEW_LLM_API_KEY: apiKey,
  };
  for (const proxyKey of [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
  ]) {
    if (parentEnv[proxyKey]) piEnv[proxyKey] = parentEnv[proxyKey];
  }
  return piEnv;
}

async function runPiReview({ config, prompt }) {
  if (config.mockPiOutput) {
    const rawOutput = await readFile(config.mockPiOutput, "utf8");
    return { rawOutput, stderr: "", exitCode: 0, timedOut: false };
  }

  const tmpAgentDir = await mkdtemp(join(tmpdir(), "officelab-pi-"));
  try {
    const modelsConfig = buildPiModelsConfig({
      baseUrl: config.baseUrl,
      modelId: config.model,
      api: config.api,
    });
    const modelsPath = join(tmpAgentDir, "models.json");
    await writeFile(modelsPath, JSON.stringify(modelsConfig, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    await chmod(modelsPath, 0o600);

    const piEnv = buildAllowlistedPiEnv({ tmpAgentDir, apiKey: config.apiKey });

    // Deliver large prompt payload over stdin to avoid Linux MAX_ARG_STRLEN (128 KiB E2BIG),
    // while keeping exact security-hardened CLI flags including -p <instruction>.
    const piArgs = [
      "--no-approve",
      "--no-extensions",
      "--no-mcp",
      "--no-skills",
      "--no-prompt-templates",
      "--no-context-files",
      "--no-session",
      "--tools",
      "read,grep,find,ls",
      "--provider",
      "byol",
      "--model",
      config.model,
      "--mode",
      "json",
      "-p",
      "\n\nComplete the read-only code review described above and output ONLY the final JSON object.",
    ];

    return await new Promise((resolvePromise, rejectPromise) => {
      const child = spawn("pi", piArgs, {
        cwd: config.prWorkdir,
        env: piEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });

      const stdoutChunks = [];
      const stderrChunks = [];
      let timedOut = false;
      let killTimer = null;

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
      child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        killTimer = setTimeout(() => {
          child.kill("SIGKILL");
        }, SIGKILL_GRACE_MS);
        killTimer.unref();
      }, config.timeoutMs);
      timeoutTimer.unref();

      child.stdin.on("error", () => {});
      child.stdin.end(prompt, "utf8");

      child.on("error", (error) => {
        clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
        rejectPromise(error);
      });

      child.on("close", (code) => {
        clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
        resolvePromise({
          rawOutput: stdoutChunks.join(""),
          stderr: stderrChunks.join(""),
          exitCode: code ?? 1,
          timedOut,
        });
      });
    });
  } finally {
    await rm(tmpAgentDir, { recursive: true, force: true });
  }
}

async function submitGitHubReview({ repository, prNumber, headSha, plan }) {
  const endpoint = `repos/${repository}/pulls/${prNumber}/reviews`;
  const apiComments = plan.inlineComments.map(({ path, line, side, body }) => ({
    path,
    line,
    side,
    body,
  }));

  const payload = {
    commit_id: headSha,
    event: plan.reviewEvent,
    body: plan.bodyMarkdown,
    ...(apiComments.length > 0 ? { comments: apiComments } : {}),
  };

  try {
    await runCommandCapture("gh", ["api", "--method", "POST", endpoint, "--input", "-"], {
      stdinText: JSON.stringify(payload),
    });
    return { fellBackToBodyOnly: false };
  } catch (error) {
    const is422 = /HTTP 422|422 Unprocessable/i.test(`${error.stderr ?? ""}\n${error.message}`);
    if (!is422 || apiComments.length === 0) throw error;

    const fallbackPayload = {
      commit_id: headSha,
      event: plan.reviewEvent,
      body: formatFallbackReviewBody(plan),
    };
    await runCommandCapture("gh", ["api", "--method", "POST", endpoint, "--input", "-"], {
      stdinText: JSON.stringify(fallbackPayload),
    });
    return { fellBackToBodyOnly: true };
  }
}

async function publishCheckRun({ config, repository, conclusion, title, summary }) {
  if (config.dryRun || !repository) {
    return { published: false };
  }
  const detailsUrl =
    config.githubServerUrl && config.githubRunId
      ? `${config.githubServerUrl}/${repository}/actions/runs/${config.githubRunId}`
      : "";
  const payload = buildCheckRunPayload({
    checkName: config.checkName,
    headSha: config.headSha,
    conclusion,
    title,
    summary,
    detailsUrl,
  });
  await runCommandCapture(
    "gh",
    ["api", "--method", "POST", `repos/${repository}/check-runs`, "--input", "-"],
    { stdinText: JSON.stringify(payload) },
  );
  if (config.githubOutputPath) {
    await appendFile(config.githubOutputPath, "check_published=true\n", "utf8");
  }
  return { published: true, checkName: payload.name, conclusion: payload.conclusion };
}

async function writeMetricsAndSummary({ config, metrics, summaryMarkdown }) {
  await mkdir(config.metricsDir, { recursive: true });
  const shortSha = config.headSha.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "head";
  const metricsPath = join(config.metricsDir, `pr-${config.prNumber}-${shortSha}.json`);
  await writeFile(metricsPath, `${JSON.stringify(metrics, null, 2)}\n`, "utf8");

  if (config.stepSummaryPath) {
    await appendFile(config.stepSummaryPath, `${summaryMarkdown}\n`, "utf8");
  }

  return metricsPath;
}

async function handleReviewError({
  config,
  repository,
  reason,
  durationMs,
  parsedStream = EMPTY_PARSED_STREAM,
  filteredDiff = { truncated: false, skippedFiles: [] },
  originalError = null,
}) {
  const checkConclusion = config.mode === "observe" ? "success" : "failure";
  const errorMetrics = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    prNumber: config.prNumber,
    headSha: config.headSha,
    baseSha: config.baseSha,
    mode: config.mode,
    model: config.model,
    checkConclusion,
    reviewEvent: null,
    durationMs,
    usage: parsedStream.usage,
    assistantTurns: parsedStream.assistantTurns,
    toolCalls: parsedStream.toolCalls,
    truncated: filteredDiff.truncated,
    skippedFiles: filteredDiff.skippedFiles,
    error: reason,
    piErrors: parsedStream.errors,
  };
  const errorSummary = [
    `## AI Code Review Error (${config.mode})`,
    "",
    `- **Reason:** ${reason}`,
    `- **Duration:** ${durationMs} ms`,
    ...(parsedStream.errors.length > 0
      ? [`- **Pi errors:** ${parsedStream.errors.join("; ")}`]
      : []),
  ].join("\n");
  const metricsPath = await writeMetricsAndSummary({
    config,
    metrics: errorMetrics,
    summaryMarkdown: errorSummary,
  });
  let checkRunResult = { published: false };
  try {
    checkRunResult = await publishCheckRun({
      config,
      repository,
      conclusion: checkConclusion,
      title: formatCheckRunTitle({ mode: config.mode, errorReason: reason }),
      summary: errorSummary,
    });
  } catch (checkError) {
    const checkMessage = checkError instanceof Error ? checkError.message : String(checkError);
    console.error(`::warning::Failed to publish AI Code Review check run: ${checkMessage}`);
    checkRunResult = { published: false, error: checkMessage };
  }
  const keepCommentJobGreen = config.eventName === "issue_comment" && checkRunResult.published;
  if (config.mode === "observe" || keepCommentJobGreen) {
    console.error(`::warning::AI Code Review error (${config.mode}): ${reason}`);
    process.exitCode = 0;
    return {
      dryRun: config.dryRun,
      metricsPath,
      checkConclusion,
      checkRunResult,
      reviewEvent: null,
      counts: null,
      publishResult: { skipped: true, fellBackToBodyOnly: false },
      summaryMarkdown: errorSummary,
      error: reason,
    };
  }
  throw originalError ?? new Error(reason);
}

export async function runReview({ env = process.env, argv = process.argv.slice(2) } = {}) {
  const startedAt = Date.now();
  const cliArgs = parseCliArgs(argv);
  const config = parseConfig(env, cliArgs);

  const range = `${config.baseSha}...${config.headSha}`;
  const [{ stdout: rawDiff }, { stdout: changedFilesRaw }] = await Promise.all([
    runCommandCapture("git", [
      "-C",
      config.prWorkdir,
      "-c",
      "core.quotepath=false",
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--unified=3",
      "--end-of-options",
      range,
      "--",
    ]),
    runCommandCapture("git", [
      "-C",
      config.prWorkdir,
      "-c",
      "core.quotepath=false",
      "diff",
      "--name-only",
      "-z",
      "--end-of-options",
      range,
      "--",
    ]),
  ]);

  const changedFiles = changedFilesRaw.split("\0").filter(Boolean);

  const diffLineIndex = parseDiffRightLines(rawDiff);
  const filteredDiff = filterDiffForReview(rawDiff, { maxChars: DEFAULT_MAX_DIFF_CHARS });

  const [codeReviewMd, rootAgentsMd, allNestedAgents, prMeta] = await Promise.all([
    readTextIfExists(join(config.trustedBaseDir, "CODE_REVIEW.md")),
    readTextIfExists(join(config.trustedBaseDir, "AGENTS.md")),
    listNestedAgentsInTrustedBase(config.trustedBaseDir),
    loadPrMetadata(config),
  ]);

  const matchingNestedPaths = selectNestedAgentsPaths(changedFiles, allNestedAgents);
  const nestedAgents = await Promise.all(
    matchingNestedPaths.map(async (relPath) => ({
      path: relPath,
      content: await readTextIfExists(join(config.trustedBaseDir, relPath)),
    })),
  );

  let repository = config.githubRepository;
  let priorThreads = [];
  if (!config.dryRun) {
    try {
      if (!repository) {
        const { stdout } = await runCommandCapture("gh", [
          "repo",
          "view",
          "--json",
          "nameWithOwner",
        ]);
        repository = JSON.parse(stdout).nameWithOwner;
      }
      priorThreads = await fetchPriorBotThreads(repository, config.prNumber);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return handleReviewError({
        config,
        repository,
        reason: `GitHub API error while loading prior review threads: ${message}`,
        durationMs: Date.now() - startedAt,
        parsedStream: EMPTY_PARSED_STREAM,
        filteredDiff,
        originalError: error,
      });
    }
  }

  const openPriorThreads = priorThreads.filter((thread) => !thread.isResolved);
  const prompt = buildReviewPrompt({
    codeReviewMd,
    rootAgentsMd,
    nestedAgents,
    prMeta,
    diff: filteredDiff.diff,
    skippedFiles: filteredDiff.skippedFiles,
    truncated: filteredDiff.truncated,
    openPriorThreads,
  });

  let piResult;
  try {
    piResult = await runPiReview({ config, prompt });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return handleReviewError({
      config,
      repository,
      reason: `Failed to execute Pi review process: ${message}`,
      durationMs: Date.now() - startedAt,
      parsedStream: EMPTY_PARSED_STREAM,
      filteredDiff,
      originalError: error,
    });
  }
  const parsedStream = parsePiJsonl(piResult.rawOutput);
  const durationMs = Date.now() - startedAt;

  const failureReason = evaluatePiRunFailure({
    piResult,
    parsedStream,
    timeoutMs: config.timeoutMs,
  });
  if (failureReason) {
    return handleReviewError({
      config,
      repository,
      reason: failureReason,
      durationMs,
      parsedStream,
      filteredDiff,
    });
  }

  let payload;
  try {
    payload = parseReviewPayload(parsedStream.finalText);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return handleReviewError({
      config,
      repository,
      reason,
      durationMs,
      parsedStream,
      filteredDiff,
      originalError: error,
    });
  }

  const plan = buildPublishPlan({
    payload,
    diffLineIndex,
    priorThreads,
    mode: config.mode,
    meta: {
      prNumber: config.prNumber,
      headSha: config.headSha,
      baseSha: config.baseSha,
      model: config.model,
      durationMs,
      usage: parsedStream.usage,
      assistantTurns: parsedStream.assistantTurns,
      toolCalls: parsedStream.toolCalls,
      truncated: filteredDiff.truncated,
      skippedFiles: filteredDiff.skippedFiles,
    },
  });

  let publishResult = { skipped: true, fellBackToBodyOnly: false };
  let checkRunResult = { published: false };
  if (!config.dryRun) {
    try {
      const submitted = await submitGitHubReview({
        repository,
        prNumber: config.prNumber,
        headSha: config.headSha,
        plan,
      });
      publishResult = { skipped: false, ...submitted };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return handleReviewError({
        config,
        repository,
        reason: `GitHub API error while submitting PR review: ${message}`,
        durationMs: Date.now() - startedAt,
        parsedStream,
        filteredDiff,
        originalError: error,
      });
    }

    try {
      checkRunResult = await publishCheckRun({
        config,
        repository,
        conclusion: plan.checkConclusion,
        title: formatCheckRunTitle({ mode: config.mode, counts: plan.counts }),
        summary: plan.summaryMarkdown,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const metricsPath = await writeMetricsAndSummary({
        config,
        metrics: { ...plan.metrics, checkRunError: message },
        summaryMarkdown: `${plan.summaryMarkdown}\n\n- **Check run error:** ${message}`,
      });
      if (config.mode === "observe") {
        console.error(
          `::warning::GitHub API error while publishing AI Code Review check run: ${message}`,
        );
        process.exitCode = 0;
        return {
          dryRun: config.dryRun,
          metricsPath,
          checkConclusion: plan.checkConclusion,
          checkRunResult: { published: false, error: message },
          reviewEvent: plan.reviewEvent,
          counts: plan.counts,
          publishResult,
          summaryMarkdown: plan.summaryMarkdown,
        };
      }
      throw error;
    }
  }

  const metricsPath = await writeMetricsAndSummary({
    config,
    metrics: plan.metrics,
    summaryMarkdown: plan.summaryMarkdown,
  });

  const result = {
    dryRun: config.dryRun,
    metricsPath,
    checkConclusion: plan.checkConclusion,
    checkRunResult,
    reviewEvent: plan.reviewEvent,
    counts: plan.counts,
    publishResult,
    summaryMarkdown: plan.summaryMarkdown,
  };

  // On issue_comment runs, GitHub binds the Actions job check to the default branch (main),
  // not the PR head SHA. Keep the job exit code 0 once the PR check run is published on headSha.
  const keepCommentJobGreen = config.eventName === "issue_comment" && checkRunResult.published;
  if (plan.checkConclusion === "failure" && keepCommentJobGreen) {
    console.error(
      `::warning::AI Code Review Gate failed on PR #${config.prNumber} (${config.headSha.slice(0, 12)}) with ${plan.counts.blocking} blocking findings.`,
    );
    process.exitCode = 0;
  } else {
    process.exitCode = plan.checkConclusion === "failure" ? 1 : 0;
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runReview()
    .then((result) => {
      console.log(
        JSON.stringify(
          {
            dryRun: result.dryRun,
            metricsPath: result.metricsPath,
            checkConclusion: result.checkConclusion,
            checkRunResult: result.checkRunResult,
            reviewEvent: result.reviewEvent,
            counts: result.counts,
            publishResult: result.publishResult,
          },
          null,
          2,
        ),
      );
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
