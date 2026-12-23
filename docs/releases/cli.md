# CLI release operations

This document is for release maintainers. Installation and usage belong in the
[CLI user guide](../../apps/cli/README.md). Run all commands below from the repository root.

## Build and release to insider-npm

Creating or pushing a tag never starts CI or publishes a package. In GitHub
Actions, manually run **Build and release CLI (manual)** (`release-cli-manual.yml`):

- `candidate`: select `main` or a `release/*` branch and enter an exact `X.Y.Z` or
  `X.Y.Z-(alpha|beta|rc).<suffix>` version.
- `insiders`: select `main` and enter `X.Y.Z-insiders.<suffix>`.
- `dev`: select a non-`main` branch in CI (or run locally through
  `pnpm release:cli:dev`) and enter `X.Y.Z-dev.<suffix>`.

`candidate` and `insiders` releases run only in GitHub Actions and verify the single
SDK baseline of the whole workspace first. `dev` releases skip the SDK baseline check.
`scripts/release/policy.mjs` enforces the package name (`officelab-cli`), channel/version
rules, and release manifest schema. The source manifest `apps/cli/package.json` keeps the
sentinel version `0.0.0`. `publish-npm-insider@v1` authenticates to
`https://insider-npm-registry.univer.work/` through GitHub Actions OIDC (`id-token: write`)
and uploads the signed receipt artifact `insider-release-v1-<version>`.

## Bootstrap a new public npm package for OIDC promotion

Before promoting a package that does not yet exist on `https://registry.npmjs.org/`
(such as the initial `officelab-cli` cutover from `univer-workspace-cli`), npm OIDC token
exchange returns HTTP 404 until the package exists and trusts the workflow. Run these
one-time steps with a maintainer npm account before running `promote-cli-public.yml`:

1. Reserve and create the initial package entry on public npm (for example, publishing a
   bootstrap version with `--access public --tag bootstrap`).
2. Bind GitHub Actions OIDC Trusted Publisher to this repository and workflow filename:

   ```bash
   npm trust github officelab-cli \
     --file promote-cli-public.yml \
     --repository dream-num/officelab \
     --allow-publish \
     --registry https://registry.npmjs.org/ \
     --yes
   ```

Keep the workflow filename `promote-cli-public.yml` unchanged so the npm Trusted Publisher
identity stays valid.

## Promote an Insider package to public npm

Run **Promote insider package to public npm (manual)** (`promote-cli-public.yml`)
on the default branch (`main`) and enter the exact candidate `version` already published
to `insider-npm` (for example `0.8.0` or `0.8.0-rc.1`).

[release-actions](https://github.com/dream-num/release-actions) owns the promotion
implementation (`promote-npm@v1`, `tag-release@v1`, and `finalize-public-promotion@v1`).
`promote-npm` locates the trusted `insider-release-v1-<version>` receipt produced by
`release-cli-manual.yml`'s `publish` job, verifies the source commit and SHA-512 integrity
of the original tarball, derives the public dist-tag (`latest` for non-regressing stable
releases, `release-<x>` for maintenance branches, or `alpha`/`beta`/`rc`), and publishes
those exact bytes to public npm via OIDC with provenance, without rebuilding or repacking.
`tag-release` then creates and pushes the immutable `v<version>` Git tag at the verified
commit.

## Submission and finalization are separate

`promote-cli-public.yml` passes `skip-retire: "true"` during submission and uploads
`batch-result.json` as evidence (never the original tarball). The downstream `finalize`
job polls `registry.npmjs.org` until `officelab-cli@<version>` is publicly visible with
matching SHA-512 integrity, and only then retires the promoted Insider artifact.

An upload error may have an unknown outcome; inspect `registry.npmjs.org` before retrying.
The `test-cli` CI stage checks `scripts/release/*.test.mjs` (policy, publisher integrity
gates, and workflow wiring). After `officelab-cli` is publicly available on npm, deprecate
the superseded `univer-workspace-cli` package rather than unpublishing it.
