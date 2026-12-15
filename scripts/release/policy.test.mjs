import assert from "node:assert/strict";
import test from "node:test";
import {
  assertReleaseContext,
  npmTagForRelease,
  parseReleaseArguments,
  RELEASE_PACKAGE_NAME,
  RELEASE_REGISTRY,
  validateReleaseManifest,
} from "./policy.mjs";

test("admits candidate, insiders, and dev for exact SemVer lines", () => {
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

test("parses one explicit release mode", () => {
  assert.deepEqual(
    parseReleaseArguments([
      "--channel=insiders",
      "--version",
      "0.4.0-insiders.test",
      "--prepare-only",
    ]),
    {
      channel: "insiders",
      mode: "prepare-only",
      version: "0.4.0-insiders.test",
    },
  );
  assert.throws(
    () => parseReleaseArguments(["--channel=dev", "--version=0.4.0-dev.test"]),
    /exactly one/u,
  );
  assert.throws(
    () =>
      parseReleaseArguments([
        "--channel=dev",
        "--version=0.4.0-dev.test",
        "--dry-run",
        "--publish",
      ]),
    /exactly one/u,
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
        GITHUB_REF_NAME: "v0.50.0",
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
  assert.doesNotThrow(() => assertReleaseContext("insiders", "0.4.0-insiders.test", env));
  assert.throws(
    () =>
      assertReleaseContext("insiders", "0.4.0-insiders.test", {
        ...env,
        GITHUB_REF_NAME: "feature/release",
      }),
    /manually dispatched from main/u,
  );
});

test("allows dev locally or via manual CI dispatch from a non-base branch", () => {
  assert.doesNotThrow(() => assertReleaseContext("dev", "0.4.0-dev.local", {}));
  const ciEnv = {
    BASE_BRANCH: "main",
    CI: "true",
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF_NAME: "feat/cli-test",
    GITHUB_REF_TYPE: "branch",
  };
  assert.doesNotThrow(() => assertReleaseContext("dev", "0.4.0-dev.ci", ciEnv));
  assert.throws(
    () => assertReleaseContext("dev", "0.4.0-dev.ci", { ...ciEnv, GITHUB_REF_NAME: "main" }),
    /non-main branch/u,
  );
});

test("validates the reviewed release manifest", () => {
  const manifest = {
    channel: "insiders",
    integrity: "sha512-dGVzdA==",
    npmTag: "insiders",
    package: RELEASE_PACKAGE_NAME,
    registry: RELEASE_REGISTRY,
    schemaVersion: 1,
    sdkVersion: "1.0.0-insiders.sdk",
    sourceSha: "a".repeat(40),
    tarball: "univer-workspace-cli-0.4.0-insiders.test.tgz",
    version: "0.4.0-insiders.test",
  };
  assert.equal(validateReleaseManifest(manifest), manifest);
  assert.throws(
    () => validateReleaseManifest({ ...manifest, registry: "https://registry.npmjs.org/" }),
    /registry/u,
  );
  assert.throws(
    () => validateReleaseManifest({ ...manifest, tarball: "../release.tgz" }),
    /basename/u,
  );
});
