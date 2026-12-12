import * as childProcess from "node:child_process";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { access, realpath } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { compileWorkspaceMarkdownSource } from "@univerjs/univer-workspace-client-core";
import { runConversionJob, jobEnvironment } from "../src/executor/jobs/run.js";
import { mapRuntimeError, timeoutError } from "../src/executor/errors.js";
import { UNIVER_LICENSE, UNIVER_LICENSE_KEY } from "../src/executor/license.js";

vi.mock("node:child_process", { spy: true });

const credentials = { license: UNIVER_LICENSE, licenseKey: UNIVER_LICENSE_KEY };
const job = {
  kind: "markdown.materialize",
  javascript: (await compileWorkspaceMarkdownSource("# Hello\n", { targetUnitId: "doc-1" }))
    .javascript,
  targetUnitId: "doc-1",
} as const;

it("forks with an explicit environment and removes its private directory", async () => {
  vi.stubEnv("MCP_EXECUTOR_TOKEN", "executor-secret");
  vi.stubEnv("MCP_RENDERER_TOKEN", "renderer-secret");
  vi.stubEnv("WORKSPACE_ORIGIN", "https://workspace.test");
  vi.stubEnv("UNIVER_LICENSE_KEY", "parent-key");
  const fixture = new URL("./fixtures/job-audit.mjs", import.meta.url);
  try {
    const result = await runConversionJob(
      job,
      credentials,
      AbortSignal.timeout(20_000),
      fixture,
    );
    const audited = result.value as { _audit: unknown };
    expect(result.initialData["id"]).toBe("doc-1");
    expect(audited._audit).toMatchObject({
      connections: 0,
      execArgv: ["--max-old-space-size=256"],
    });
    const audit = z
      .object({ env: z.record(z.string(), z.string()), cwd: z.string() })
      .parse(audited._audit);
    const { __CF_USER_TEXT_ENCODING: _macOSRuntime, ...env } = audit.env;
    expect(env).toEqual(jobEnvironment(env["HOME"]!));
    expect(join(await realpath(dirname(env["HOME"]!)), basename(env["HOME"]!))).toBe(audit.cwd);
    expect(JSON.stringify(audit)).not.toMatch(
      /executor-secret|renderer-secret|parent-key|workspace\.test|session|grant/i,
    );
    await expect(access(audit.cwd)).rejects.toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
}, 25_000);

it.each([
  { mode: "exit", exitCode: 7, signal: null },
  { mode: "signal", exitCode: null, signal: "SIGTERM" },
  { mode: "large", exitCode: 7, signal: null },
  { mode: "invalid", exitCode: null, signal: "SIGKILL" },
])(
  "preserves internal crash diagnostics for $mode without leaking them to tool callers",
  async ({ mode, exitCode, signal }) => {
    let crashed: unknown;
    try {
      await runConversionJob(
        { ...job, targetUnitId: mode },
        credentials,
        AbortSignal.timeout(5000),
        new URL("./fixtures/job-crash.mjs", import.meta.url),
      );
    } catch (error) {
      crashed = error;
    }
    expect(crashed).toBeInstanceOf(Error);
    if (!(crashed instanceof Error)) throw new Error("Expected a conversion crash");
    const diagnostics = z
      .object({
        jobKind: z.literal("markdown.materialize"),
        exitCode: z.number().nullable(),
        signal: z.string().nullable(),
        stderrTail: z.string(),
      })
      .parse(crashed.cause);
    expect(diagnostics).toMatchObject({ jobKind: "markdown.materialize", exitCode, signal });
    expect(diagnostics.stderrTail).toContain("native conversion failed");
    expect(diagnostics.stderrTail).toContain("fixture-secret");
    expect(diagnostics.stderrTail.endsWith("fixture-private-content\n")).toBe(true);
    expect(Buffer.byteLength(diagnostics.stderrTail)).toBeLessThanOrEqual(16 * 1024);
    if (mode === "large") {
      expect(Buffer.byteLength(diagnostics.stderrTail)).toBe(16 * 1024);
      expect(diagnostics.stderrTail).not.toContain("discarded-prefix");
    }
    if (mode === "invalid") expect(crashed.message).toContain("invalid result");
    expect(crashed.message).not.toContain("memory limit");
    expect(Object.getOwnPropertyDescriptor(crashed, "cause")?.enumerable).toBe(false);
    for (const effect of ["write", "read"] as const) {
      const wire = mapRuntimeError(crashed, effect);
      expect(wire).toMatchObject({
        code: "workspace-job-crashed",
        outcome: "tool_error",
        detail: null,
      });
      expect(JSON.stringify(wire)).not.toMatch(
        /native conversion failed|fixture-secret|fixture-private-content|stderrTail|exitCode|SIGTERM|SIGKILL/,
      );
    }
    expect(JSON.stringify(crashed)).not.toMatch(
      /fixture-secret|fixture-private-content|stderrTail/,
    );
  },
);

it.each(["read", "write"] as const)(
  "kills a hung child at the remaining %s deadline",
  async (effect) => {
    const controller = new AbortController();
    const { fork } = await vi.importActual<typeof childProcess>("node:child_process");
    const forked = vi.mocked(childProcess.fork).mockImplementation((...args) => {
      const child = fork(...args);
      child.once("message", () => controller.abort(timeoutError(effect)));
      return child;
    });
    try {
      await expect(
        runConversionJob(
          job,
          credentials,
          controller.signal,
          new URL("./fixtures/job-hang.mjs", import.meta.url),
        ),
      ).rejects.toMatchObject({
        wire: {
          code: effect === "read" ? "workspace-executor-timeout" : "workspace-result-unknown",
        },
      });
    } finally {
      forked.mockRestore();
    }
  },
);
