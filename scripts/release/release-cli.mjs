import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverWorkspacePackages,
  resolveWorkspaceSdkBaseline,
  validateWorkspaceSdkDependencies,
} from "../update-sdk-dependencies.mjs";

const RELEASE_PACKAGE_NAME = "officelab-cli";
const SOURCE_PACKAGE_VERSION = "0.0.0";
const EXACT_SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const DEV_VERSION_PATTERN = /-dev(?:\.|$)/u;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const appRoot = join(repoRoot, "apps", "cli");
const packageRoot = join(appRoot, "package-dist");
const releaseRoot = join(repoRoot, ".release");
const version = parseVersion(process.argv.slice(2));

await assertSourceManifest();
let sdkVersion;
if (!DEV_VERSION_PATTERN.test(version)) {
  const packages = await discoverWorkspacePackages(repoRoot);
  sdkVersion = resolveWorkspaceSdkBaseline(packages);
  validateWorkspaceSdkDependencies(packages, sdkVersion);
}

await rm(releaseRoot, { force: true, recursive: true });
await mkdir(releaseRoot, { recursive: true });
run("pnpm", ["package:workspace-cli", "--", `--version=${version}`], repoRoot);
run("pnpm", ["--filter", RELEASE_PACKAGE_NAME, "package:smoke"], repoRoot);

const packed = JSON.parse(
  capture(
    "npm",
    ["pack", packageRoot, "--ignore-scripts", "--json", "--pack-destination", releaseRoot],
    repoRoot,
    { ...process.env, npm_config_cache: join(releaseRoot, "npm-cache") },
  ),
);
if (!Array.isArray(packed) || packed.length !== 1 || typeof packed[0]?.filename !== "string") {
  throw new Error("npm pack must report exactly one release tarball.");
}

const packageManifest = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
if (packageManifest.name !== RELEASE_PACKAGE_NAME || packageManifest.version !== version) {
  throw new Error("Packaged CLI identity does not match the requested release.");
}

process.stdout.write(
  `${JSON.stringify(
    {
      package: RELEASE_PACKAGE_NAME,
      tarball: packed[0].filename,
      version,
      ...(sdkVersion === undefined ? {} : { sdkVersion }),
    },
    null,
    2,
  )}\n`,
);

function parseVersion(argv) {
  let parsed;
  const args = argv.filter((argument) => argument !== "--");
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument.startsWith("--version=")) {
      if (parsed !== undefined) throw new Error("Release argument --version may be provided only once.");
      parsed = argument.slice("--version=".length);
      continue;
    }
    if (argument === "--version") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error("--version requires a value.");
      if (parsed !== undefined) throw new Error("Release argument --version may be provided only once.");
      parsed = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown release argument: ${argument}`);
  }
  if (typeof parsed !== "string" || !EXACT_SEMVER_PATTERN.test(parsed)) {
    throw new Error(`Release version must be an exact SemVer version: ${String(parsed)}`);
  }
  return parsed;
}

async function assertSourceManifest() {
  const manifest = JSON.parse(await readFile(join(appRoot, "package.json"), "utf8"));
  if (manifest.name !== RELEASE_PACKAGE_NAME) {
    throw new Error(`Source package must be ${RELEASE_PACKAGE_NAME}.`);
  }
  if (manifest.version !== SOURCE_PACKAGE_VERSION) {
    throw new Error(
      `Source package version must remain ${SOURCE_PACKAGE_VERSION}, got ${String(manifest.version)}.`,
    );
  }
  if (manifest.private !== true) {
    throw new Error("Source package must remain private.");
  }
}

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    shell: process.platform === "win32",
    stdio: "inherit",
  });
  if (result.error !== undefined) {
    throw new Error(`Unable to run ${command}.`, { cause: result.error });
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with status ${String(result.status)}.`);
  }
}

function capture(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env,
    shell: process.platform === "win32",
  });
  if (result.error !== undefined) {
    throw new Error(`Unable to run ${command}.`, { cause: result.error });
  }
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed with status ${String(result.status)}:\n${result.stderr}`,
    );
  }
  return result.stdout.trim();
}
