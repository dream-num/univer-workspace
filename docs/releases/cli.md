# CLI release operations

This document is for release maintainers. Installation and usage belong in the
[CLI user guide](../../apps/cli/README.md). All releases run in GitHub Actions; local
scripts serve local build and verification only.

## Build and release to Insider NPM

Creating or pushing a tag never starts CI or publishes a package. In GitHub Actions,
manually run **Release CLI to Insider NPM** (`release.yml`) and enter a single exact
SemVer `version`. The workflow infers the channel from the version and validates the branch:

- `candidate`: run on `main` or a `release/*` branch with `X.Y.Z` or
  `X.Y.Z-(alpha|beta|rc).<suffix>` (e.g. `0.1.0` or `0.1.0-rc.1`).
- `insiders`: run on `main` with `X.Y.Z-insiders.<suffix>`.
- `dev`: run on a non-`main` branch with `X.Y.Z-dev.<suffix>`.

`candidate` and `insiders` releases run only in GitHub Actions and verify the single SDK
baseline of the whole workspace first. `dev` releases skip the SDK baseline check.
`scripts/release/policy.mjs` enforces the package name (`officelab-cli`) and channel/branch
rules. The source manifest `apps/cli/package.json` keeps the sentinel version `0.0.0`.
`publish-npm-insider@v1` authenticates to Insider NPM through GitHub Actions OIDC
(`id-token: write`) and uploads the signed receipt artifact `insider-release-v1-<version>`.

## Bootstrap a new public npm package for OIDC promotion

Before promoting a new package on `https://registry.npmjs.org/` (such as the initial
`officelab-cli` cutover from `univer-workspace-cli`), npm OIDC token exchange returns
HTTP 404 until the package exists and trusts the promotion workflow. Run these one-time
steps with a maintainer npm account before running `promote-public.yml`:

1. Reserve and create the initial package entry on public npm (for example, publishing a
   placeholder `0.0.0` or `0.0.1` version with `--access public`).
2. Bind GitHub Actions OIDC Trusted Publisher to this repository and workflow filename:

   ```bash
   npm trust github officelab-cli \
     --file promote-public.yml \
     --repo dream-num/officelab \
     --allow-publish \
     --registry https://registry.npmjs.org/ \
     --yes
   ```

Keep the workflow filename `promote-public.yml` unchanged so the npm Trusted Publisher
identity stays valid.

## Promote an Insider package to public npm

Run **Promote Public NPM** (`promote-public.yml`) on the default branch (`main`) and enter
the exact candidate `version` already published to Insider NPM (for example `0.1.0` or
`0.1.0-rc.1`).

[release-actions](https://github.com/dream-num/release-actions) owns the promotion
implementation (`promote-npm@v1`, `tag-release@v1`, and `finalize-public-promotion@v1`).
`promote-npm` locates the trusted `insider-release-v1-<version>` receipt produced by
`release.yml`'s `publish` job, verifies the source commit and SHA-512 integrity of the
original tarball, derives the public dist-tag (`latest` for non-regressing stable releases,
`release-<x>` for maintenance branches, or `alpha`/`beta`/`rc`), and publishes those exact
bytes to public npm via OIDC with `--provenance`, without rebuilding or repacking.
`tag-release` then creates and pushes the immutable `cli-v<version>` Git tag at the
verified commit via the GitHub API.

## Submission and finalization are separate

`promote-public.yml` passes `skip-retire: "true"` during submission and uploads
`batch-result.json` as evidence (never the original tarball). The downstream `finalize`
job polls `registry.npmjs.org` until `officelab-cli@<version>` is publicly visible with
matching SHA-512 integrity, and only then retires the promoted Insider artifact.

An upload error may have an unknown outcome; inspect `registry.npmjs.org` before retrying.
The `test-cli` CI stage checks `scripts/release/*.test.mjs` (policy and workflow wiring).
After `officelab-cli` is publicly available on npm, deprecate the superseded
`univer-workspace-cli` package (and `officelab@0.0.1` if reserved as a placeholder) rather
than unpublishing.
