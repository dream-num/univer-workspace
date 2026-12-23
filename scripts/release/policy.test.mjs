import assert from "node:assert/strict";
import test from "node:test";
import {
  assertReleaseContext,
  npmTagForRelease,
  parseReleaseArguments,
  resolveReleaseChannel,
} from "./policy.mjs";

test("derives release channel and npm dist-tag from exact SemVer", () => {
  assert.equal(resolveReleaseChannel("0.1.0"), "candidate");
  assert.equal(resolveReleaseChannel("0.1.0-alpha.1"), "candidate");
  assert.equal(resolveReleaseChannel("0.1.0-beta.2"), "candidate");
  assert.equal(resolveReleaseChannel("0.1.0-rc.3"), "candidate");
  assert.equal(resolveReleaseChannel("0.1.0-insiders.20260816-a1b2c3d"), "insiders");
  assert.equal(resolveReleaseChannel("0.1.0-dev.feature-a1b2c3d"), "dev");
  assert.throws(() => resolveReleaseChannel("0.1.0-insider.1"), /Release version must match/u);
  assert.throws(() => resolveReleaseChannel("v0.1.0"), /exact SemVer/u);

  assert.equal(npmTagForRelease("candidate", "0.50.0"), "latest");
  assert.equal(npmTagForRelease("candidate", "0.50.0-alpha.1"), "alpha");
  assert.equal(npmTagForRelease("candidate", "0.50.0-beta.2"), "beta");
  assert.equal(npmTagForRelease("candidate", "0.50.0-rc.3"), "rc");
  assert.equal(npmTagForRelease("insiders", "2.3.4-insiders.20260816-a1b2c3d"), "insiders");
  assert.equal(npmTagForRelease("dev", "10.20.30-dev.feature-a1b2c3d"), "dev");
  assert.throws(() => npmTagForRelease("candidate", "0.50.0-insiders.1"), /candidate requires/u);
  assert.throws(() => npmTagForRelease("insiders", "2.3.4-insider.1"), /-insiders/u);
  assert.throws(() => npmTagForRelease("dev", "10.20.30"), /-dev/u);
  assert.throws(() => npmTagForRelease("latest", "0.50.0"), /Unsupported/u);
});

test("parses exact version argument without legacy channel or publish flags", () => {
  assert.deepEqual(parseReleaseArguments(["--", "--version=0.1.0-insiders.test"]), {
    version: "0.1.0-insiders.test",
  });
  assert.deepEqual(parseReleaseArguments(["--version", "0.1.0"]), {
    version: "0.1.0",
  });
  assert.throws(() => parseReleaseArguments([]), /requires --version/u);
  assert.throws(
    () => parseReleaseArguments(["--version=0.1.0", "--publish"]),
    /Unknown release argument/u,
  );
  assert.throws(
    () => parseReleaseArguments(["--channel=dev", "--version=0.1.0-dev.test"]),
    /Unknown release argument/u,
  );
});

test("gates candidate to manual dispatch from main or release/* without pre-tagging", () => {
  const env = {
    BASE_BRANCH: "main",
    CI: "true",
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF_NAME: "main",
    GITHUB_REF_TYPE: "branch",
  };
  assert.doesNotThrow(() => assertReleaseContext("candidate", "0.50.0", env));
  assert.doesNotThrow(() =>
    assertReleaseContext("candidate", "0.50.0-rc.1", {
      ...env,
      GITHUB_REF_NAME: "release/0.50",
    }),
  );
  assert.throws(
    () => assertReleaseContext("candidate", "0.50.0", { ...env, GITHUB_EVENT_NAME: "push" }),
    /manually dispatched/u,
  );
  assert.throws(
    () =>
      assertReleaseContext("candidate", "0.50.0", {
        ...env,
        GITHUB_REF_NAME: "cli-v0.50.0",
        GITHUB_REF_TYPE: "tag",
      }),
    /main or a release\/\* branch/u,
  );
  assert.throws(
    () =>
      assertReleaseContext("candidate", "0.50.0", {
        ...env,
        GITHUB_ACTIONS: "false",
      }),
    /only in GitHub Actions/u,
  );
});

test("gates insiders to a manual dispatch from the base branch", () => {
  const env = {
    BASE_BRANCH: "main",
    CI: "true",
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF_NAME: "main",
    GITHUB_REF_TYPE: "branch",
  };
  assert.doesNotThrow(() => assertReleaseContext("insiders", "0.1.0-insiders.test", env));
  assert.throws(
    () =>
      assertReleaseContext("insiders", "0.1.0-insiders.test", {
        ...env,
        GITHUB_REF_NAME: "feature/release",
      }),
    /manually dispatched from main/u,
  );
});

test("allows dev locally for dry-run packing or via manual CI dispatch from a non-base branch", () => {
  assert.doesNotThrow(() => assertReleaseContext("dev", "0.1.0-dev.local", {}));
  const ciEnv = {
    BASE_BRANCH: "main",
    CI: "true",
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF_NAME: "feat/cli-test",
    GITHUB_REF_TYPE: "branch",
  };
  assert.doesNotThrow(() => assertReleaseContext("dev", "0.1.0-dev.ci", ciEnv));
  assert.throws(
    () => assertReleaseContext("dev", "0.1.0-dev.ci", { ...ciEnv, GITHUB_REF_NAME: "main" }),
    /non-main branch/u,
  );
});
