import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(new URL("../../.github/workflows/npm-publish.yml", import.meta.url), "utf8");
const guard = "github.repository == 'RandSeedOrg/RandseedSDK' && github.ref == 'refs/heads/main'";
const archive = '"$RUNNER_TEMP/randseed-cli/randseed-cli.tgz"';
const github = expression => "${{ " + expression + " }}";

function block(source, indent, key) {
  const prefix = " ".repeat(indent);
  const lines = source.split("\n");
  const start = lines.findIndex(line => line === `${prefix}${key}:`);
  assert.notEqual(start, -1, key);
  const next = lines.findIndex((line, index) => index > start && line.trim() && !line.startsWith(prefix + " "));
  return lines.slice(start + 1, next === -1 ? undefined : next).join("\n");
}

function ordered(source, steps) {
  let cursor = 0;
  for (const step of steps) {
    const next = source.indexOf(step, cursor);
    assert.ok(next >= cursor, `Missing or out-of-order step ${step}`);
    cursor = next + step.length;
  }
}

const jobs = block(workflow, 0, "jobs");
const verify = block(jobs, 2, "verify");
const publish = block(jobs, 2, "publish");

test("npm release is manual with only beta/latest and opt-in publication inputs", () => {
  assert.match(workflow, /^name: npm publish$/m);
  const trigger = block(workflow, 0, "on");
  assert.deepEqual([...trigger.matchAll(/^  (\w+):$/gm)].map(match => match[1]), ["workflow_dispatch"]);
  const dispatch = block(trigger, 2, "workflow_dispatch");
  const inputs = block(dispatch, 4, "inputs");
  assert.deepEqual([...inputs.matchAll(/^      (\w+):$/gm)].map(match => match[1]), ["npm_tag", "publish"]);
  const tag = block(inputs, 6, "npm_tag");
  assert.ok(tag.includes("type: choice"));
  assert.deepEqual([...tag.matchAll(/^          - (\w+)$/gm)].map(match => match[1]), ["beta", "latest"]);
  assert.ok(tag.includes("default: latest"));
  assert.ok(tag.includes("required: true"));
  assert.match(block(inputs, 6, "publish"), /type: boolean\n        default: false\n        required: true/);
});

test("both jobs select official main before checkout and bind to the dispatch SHA", () => {
  assert.deepEqual([...jobs.matchAll(/^  (\w+):$/gm)].map(match => match[1]), ["verify", "publish"]);
  assert.match(verify, /^    if: /);
  assert.ok(verify.startsWith(`    if: ${guard}\n`));
  assert.ok(publish.startsWith(`    if: inputs.publish && ${guard}\n`));
  for (const job of [verify, publish]) {
    assert.ok(job.includes(`ref: ${github("github.sha")}`));
    assert.ok(job.includes("persist-credentials: false"));
    assert.ok(job.includes('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"'));
    assert.match(job, /node-version: '24'/);
  }
  assert.equal(block(workflow, 0, "permissions").trim(), "contents: read");
  assert.match(block(workflow, 0, "concurrency"), /cancel-in-progress: false/);
  assert.ok(!workflow.includes("ref_protected"));
});

test("verification builds and uploads the exact checked artifact without credentials", () => {
  ordered(verify, [
    "scripts/verify-cli-release.mjs request", "npm ci --ignore-scripts", "npm run build",
    "node --test node/test/cli-*.test.mjs", "node scripts/pack-cli.mjs",
    `scripts/verify-cli-release.mjs artifact ${archive}`, "actions/upload-artifact@v4",
  ]);
  assert.ok(verify.includes(`sha256: ${github("steps.artifact.outputs.sha256")}`));
  assert.ok(verify.includes(`version: ${github("steps.artifact.outputs.version")}`));
  assert.ok(verify.includes(`path: ${github("runner.temp")}/randseed-cli/randseed-cli.tgz`));
  assert.match(verify, /if-no-files-found: error/);
  assert.doesNotMatch(verify, /secrets\.|NODE_AUTH_TOKEN|npm publish/);
});

test("publish verifies the same archive and only the last step can read the token", () => {
  ordered(publish, [
    "needs: verify", "environment: 'NPM Release'", "actions/download-artifact@v4",
    "name: randseed-cli", `CLI_DIGEST: ${github("needs.verify.outputs.sha256")}`,
    `CLI_VERSION: ${github("needs.verify.outputs.version")}`,
    `scripts/verify-cli-release.mjs publish ${archive}`, "name: Publish the verified CLI tarball",
    `NODE_AUTH_TOKEN: ${github("secrets.NPM_TOKEN")}`, 'if [ -z "${NODE_AUTH_TOKEN:-}" ]',
    `npm publish ${archive} --ignore-scripts --registry https://registry.npmjs.org --access public --tag "$NPM_TAG"`,
  ]);
  assert.deepEqual(workflow.match(/secrets\.[\w-]+/g), ["secrets.NPM_TOKEN"]);
  assert.doesNotMatch(publish, /npm ci|npm run build|scripts\/pack-cli.mjs|\b(run-id|repository):/);
  assert.deepEqual([...workflow.matchAll(/\$\{\{ inputs\.(\w+) \}\}/g)].map(match => match[1]), ["npm_tag", "publish"]);
});
