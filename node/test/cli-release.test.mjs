import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { verifyArtifact, verifyRequest } from "../../scripts/verify-cli-release.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const VERIFY = fileURLToPath(new URL("../../scripts/verify-cli-release.mjs", import.meta.url));
const PACK = fileURLToPath(new URL("../../scripts/pack-cli.mjs", import.meta.url));
const sha = "a".repeat(40);
const request = { GITHUB_REPOSITORY: "RandSeedOrg/RandseedSDK", GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: sha, NPM_TAG: "latest", PUBLISH: "false" };

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), "randseed-cli-release-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function archive(t, overrides = {}) {
  const directory = temporary(t);
  mkdirSync(join(directory, "package"));
  const manifest = {
    name: "@randseed/cli", version: "0.1.0", randseedSourceCommit: sha,
    repository: { type: "git", url: "git+https://github.com/RandSeedOrg/RandseedSDK.git" },
    bin: { randseed: "node/bin/randseed.mjs" }, ...overrides,
  };
  writeFileSync(join(directory, "package", "package.json"), JSON.stringify(manifest));
  const path = join(directory, "randseed-cli.tgz");
  execFileSync("tar", ["--create", "--gzip", "--file", path, "-C", directory, "package"]);
  return path;
}

test("only official main can verify or request publishing with beta or latest", () => {
  for (const tag of ["latest", "beta"]) {
    for (const publish of ["true", "false"]) {
      assert.doesNotThrow(() => verifyRequest({ ...request, NPM_TAG: tag, PUBLISH: publish }));
    }
  }
  for (const ref of ["refs/heads/feature", "refs/pull/51/merge", "refs/tags/main"]) {
    assert.throws(() => verifyRequest({ ...request, GITHUB_REF: ref }), /main branch/);
  }
  assert.throws(() => verifyRequest({ ...request, GITHUB_REPOSITORY: "fork/RandseedSDK" }), /main branch/);
  for (const candidate of ["main", sha.slice(1), sha.toUpperCase(), sha + "\n"]) {
    assert.throws(() => verifyRequest({ ...request, GITHUB_SHA: candidate }), /full RandseedSDK commit/);
  }
  assert.throws(() => verifyRequest({ ...request, NPM_TAG: "unknown" }), /beta or latest/);
  assert.throws(() => verifyRequest({ ...request, PUBLISH: "yes" }), /whether to publish/);
});

test("archive bytes must match the verified digest, version, and commit", t => {
  const path = archive(t);
  const metadata = verifyArtifact(path, sha);
  assert.match(metadata.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(verifyArtifact(path, sha, metadata), metadata);
  assert.throws(() => verifyArtifact(path, sha, { ...metadata, sha256: "0".repeat(64) }), /digest/);
  assert.throws(() => verifyArtifact(path, sha, { ...metadata, version: "0.2.0" }), /version/);
  assert.throws(() => verifyArtifact(path, "b".repeat(40), metadata), /identity or SDK source/);
  const symlink = join(temporary(t), "linked.tgz");
  symlinkSync(path, symlink);
  assert.throws(() => verifyArtifact(symlink, sha), /invalid CLI artifact/i);
});

test("rejects private SDK, other registries and lifecycle or dependency declarations", t => {
  for (const [overrides, expected] of [
    [{ name: "@randseed/server-sdk" }, /identity/],
    [{ private: true }, /identity/],
    [{ repository: { type: "git", url: "git+https://example.invalid/private" } }, /identity/],
    [{ version: "not-a-version" }, /identity/],
    [{ bin: { randseed: "node/bin/randseed.mjs", other: "another.mjs" } }, /exactly the randseed/],
    [{ scripts: { prepare: "exit 1" } }, /self-contained/],
    [{ dependencies: {} }, /self-contained/],
    [{ publishConfig: { registry: "https://example.invalid" } }, /public npm registry/],
  ]) {
    assert.throws(() => verifyArtifact(archive(t, overrides), sha), expected);
  }
});

test("verifies the real packed CLI and writes only controlled workflow outputs", t => {
  const output = temporary(t);
  execFileSync(process.execPath, [PACK, output], { cwd: ROOT });
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const path = join(output, "randseed-cli.tgz");
  const githubOutput = join(output, "outputs.txt");
  const env = { ...request, PATH: process.env.PATH, GITHUB_SHA: commit, GITHUB_OUTPUT: githubOutput };
  const metadata = verifyArtifact(path, commit);
  const run = (command, options = {}) => spawnSync(process.execPath, [VERIFY, command, path], {
    encoding: "utf8", env: { ...env, ...options },
  });
  assert.equal(run("artifact").status, 0);
  assert.equal(readFileSync(githubOutput, "utf8"), `sha256=${metadata.sha256}\nversion=${metadata.version}\n`);
  const expected = { CLI_DIGEST: metadata.sha256, CLI_VERSION: metadata.version };
  assert.equal(run("publish", expected).status, 1);
  assert.equal(run("publish", { ...expected, PUBLISH: "true" }).status, 0);
});
