import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("release workflow uses single version input and OIDC publish-npm-insider without pre-tagging", async () => {
  const workflow = await readFile(
    new URL("../../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  const schema = workflow.split("    inputs:\n")[1].split("\npermissions:")[0];
  assert.deepEqual(
    [...schema.matchAll(/^      ([^:\n ]+):/gmu)].map((x) => x[1]),
    ["version"],
  );
  assert.match(workflow, /fetch-depth: 0/u);
  assert.match(workflow, /persist-credentials: false/u);
  assert.match(workflow, /id: publish\s+name: Publish tarball to Insider NPM/u);
  assert.match(workflow, /uses: dream-num\/release-actions\/publish-npm-insider@v1/u);
  assert.match(workflow, /uses: dream-num\/release-actions\/notify-release@v1/u);
  assert.match(workflow, /channel: \$\{\{ steps\.publish\.outputs\.channel \}\}/u);
  assert.doesNotMatch(workflow, /NPM_TOKEN|publish-cli\.mjs|policy\.mjs|GITHUB_REF_TYPE.*tag|@v4\b/u);
});

test("credentialed promotion workflow stays manual/default-branch only with receipt-driven promote-npm and cli-v tag-release", async () => {
  const workflow = await readFile(
    new URL("../../.github/workflows/promote-public.yml", import.meta.url),
    "utf8",
  );
  const gate = workflow.split("  promote:\n")[1].split("    runs-on:")[0];
  assert.match(gate, /github.event_name == 'workflow_dispatch'/u);
  assert.match(
    gate,
    /github.ref == format\('refs\/heads\/\{0\}', github.event.repository.default_branch\)/u,
  );
  assert.doesNotMatch(gate, /github.repository ==|\|\|/u);
  assert.doesNotMatch(workflow, /pull_request:|  test:|needs: test|inputs.publish|actions\/checkout/u);
  const schema = workflow.split("    inputs:\n")[1].split("\npermissions:")[0];
  assert.deepEqual(
    [...schema.matchAll(/^      ([^:\n ]+):/gmu)].map((x) => x[1]),
    ["version"],
  );
  assert.match(schema, /version:[\s\S]*type: string/u);
  assert.match(workflow, /actions: read/u);
  assert.match(workflow, /contents: write/u);
  assert.match(workflow, /id-token: write/u);
  assert.match(workflow, /mode: submit/u);
  assert.match(workflow, /provenance: "true"/u);
  assert.match(workflow, /source-workflow: release\.yml/u);
  assert.match(workflow, /publish-job: publish/u);
  assert.match(workflow, /uses: dream-num\/release-actions\/tag-release@v1/u);
  assert.match(workflow, /tag: cli-v\$\{\{ steps\.promote\.outputs\.version \}\}/u);
  assert.doesNotMatch(
    workflow,
    /assemble-npm-batch|resolve-npm-source-run|promoted|dry_run|batch:|@v4\b/u,
  );
  const actions = workflow.match(/uses: dream-num\/release-actions\/promote-npm@v1$/gmu);
  assert.equal(actions?.length, 1);
  const ci = await readFile(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(
    ci,
    /if: matrix.stage == 'test-cli'\s+run: node --test scripts\/release\/\*.test\.mjs/u,
  );
  assert.doesNotMatch(ci, /id-token: write|secrets\.NPM_TOKEN/u);
});
