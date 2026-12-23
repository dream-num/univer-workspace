export const RELEASE_PACKAGE_NAME = "officelab-cli";
export const RELEASE_REGISTRY = "https://insider-npm-registry.univer.work/";
export const SOURCE_PACKAGE_VERSION = "0.0.0";

const EXACT_SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const STABLE_SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
const CANDIDATE_PRERELEASE_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-(alpha|beta|rc)\.[0-9A-Za-z.-]+$/u;
const INSIDERS_SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-insiders\.[0-9A-Za-z.-]+$/u;
const DEV_SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-dev\.[0-9A-Za-z.-]+$/u;

export function assertExactSemver(version, label = "Version") {
  if (typeof version !== "string" || !EXACT_SEMVER_PATTERN.test(version)) {
    throw new Error(`${label} must be an exact SemVer version: ${String(version)}`);
  }
  return version;
}

export function resolveReleaseChannel(version) {
  assertExactSemver(version, "Release version");
  if (STABLE_SEMVER_PATTERN.test(version) || CANDIDATE_PRERELEASE_PATTERN.test(version)) {
    return "candidate";
  }
  if (INSIDERS_SEMVER_PATTERN.test(version)) {
    return "insiders";
  }
  if (DEV_SEMVER_PATTERN.test(version)) {
    return "dev";
  }
  throw new Error(
    `Release version must match X.Y.Z, X.Y.Z-(alpha|beta|rc).<suffix>, X.Y.Z-insiders.<suffix>, or X.Y.Z-dev.<suffix>, got ${version}`,
  );
}

export function npmTagForRelease(channel, version) {
  assertExactSemver(version, "Release version");
  if (channel === "candidate") {
    if (STABLE_SEMVER_PATTERN.test(version)) {
      return "latest";
    }
    const prerelease = CANDIDATE_PRERELEASE_PATTERN.exec(version);
    if (prerelease !== null) {
      return prerelease[4];
    }
    throw new Error(`candidate requires X.Y.Z or X.Y.Z-(alpha|beta|rc).<suffix>, got ${version}`);
  }
  if (channel === "insiders") {
    if (!INSIDERS_SEMVER_PATTERN.test(version)) {
      throw new Error(`insiders requires X.Y.Z-insiders.<suffix>, got ${version}`);
    }
    return "insiders";
  }
  if (channel === "dev") {
    if (!DEV_SEMVER_PATTERN.test(version)) {
      throw new Error(`dev requires X.Y.Z-dev.<suffix>, got ${version}`);
    }
    return "dev";
  }
  throw new Error(`Unsupported release channel: ${String(channel)}`);
}

export function assertReleaseContext(channel, version, env) {
  npmTagForRelease(channel, version);
  const inGitHubActions = env.GITHUB_ACTIONS === "true";
  const inCi = env.CI === "true";
  if (channel === "dev") {
    if (!inGitHubActions && !inCi) {
      return;
    }
    const baseBranch = env.BASE_BRANCH;
    if (typeof baseBranch !== "string" || baseBranch.length === 0) {
      throw new Error("CI release requires BASE_BRANCH.");
    }
    if (
      env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      env.GITHUB_REF_TYPE !== "branch" ||
      env.GITHUB_REF_NAME === baseBranch
    ) {
      throw new Error(`dev must be manually dispatched from a non-${baseBranch} branch in CI.`);
    }
    return;
  }
  if (!inGitHubActions || !inCi) {
    throw new Error(`${channel} releases can run only in GitHub Actions CI.`);
  }
  const baseBranch = env.BASE_BRANCH;
  if (typeof baseBranch !== "string" || baseBranch.length === 0) {
    throw new Error("CI release requires BASE_BRANCH.");
  }
  if (channel === "candidate") {
    const isAllowedBranch =
      env.GITHUB_REF_TYPE === "branch" &&
      (env.GITHUB_REF_NAME === baseBranch ||
        (typeof env.GITHUB_REF_NAME === "string" && env.GITHUB_REF_NAME.startsWith("release/")));
    if (env.GITHUB_EVENT_NAME !== "workflow_dispatch" || !isAllowedBranch) {
      throw new Error(
        `candidate must be manually dispatched from ${baseBranch} or a release/* branch.`,
      );
    }
    return;
  }
  if (
    env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    env.GITHUB_REF_TYPE !== "branch" ||
    env.GITHUB_REF_NAME !== baseBranch
  ) {
    throw new Error(`insiders must be manually dispatched from ${baseBranch}.`);
  }
}

export function parseReleaseArguments(argv) {
  let version;
  const args = argv.filter((argument) => argument !== "--");
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument.startsWith("--version=")) {
      if (version !== undefined) {
        throw new Error("Release argument --version may be provided only once.");
      }
      version = argument.slice("--version=".length);
      continue;
    }
    if (argument === "--version") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error("--version requires a value.");
      }
      if (version !== undefined) {
        throw new Error("Release argument --version may be provided only once.");
      }
      version = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown release argument: ${argument}`);
  }
  if (version === undefined || version.length === 0) {
    throw new Error("Release requires --version.");
  }
  return { version };
}
