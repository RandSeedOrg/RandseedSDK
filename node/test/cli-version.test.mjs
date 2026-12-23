import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkCliVersion } from "../../scripts/check-cli-version.mjs";

const CLI = fileURLToPath(new URL("../../scripts/check-cli-version.mjs", import.meta.url));
const NAME = "@randseed/cli";
const BASE = "a".repeat(40);
const NEXT = "b".repeat(40);

function pack(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), "randseed-cli-version-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "cli.tgz");
  const files = {
    "node.mjs": options.code ?? "export default 1;\n",
    "package.json": JSON.stringify({
      name: NAME, version: options.version ?? "0.2.1", randseedSourceCommit: options.sha ?? BASE,
      repository: { type: "git", url: "git+https://github.com/RandSeedOrg/RandseedSDK.git" },
      bin: { randseed: "node/bin/randseed.mjs" }, ...options.manifest,
    }),
    ...options.files,
  };
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(join(directory, name), bytes);
    chmodSync(join(directory, name), options.mode?.[name] ?? 0o644);
  }
  const names = Object.keys(files);
  if (options.reverse) names.reverse();
  execFileSync("tar", ["--format=ustar", "-czf", path, "-C", directory,
    "--transform=s|^|package/|", `--mtime=${options.date ?? "2024-01-01"}`, ...names]);
  return path;
}

function registry(latest = "0.2.1", extra = []) {
  return async (url, init) => {
    assert.equal(url, "https://registry.npmjs.org/@randseed%2fcli");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal);
    assert.deepEqual(Object.keys(init.headers), ["accept"]);
    return Response.json({ name: NAME, "dist-tags": { latest }, versions:
      Object.fromEntries([latest, ...extra].map(version => [version, { version }])) });
  };
}

test("equivalent contents skip the registry and ignore source and container metadata", async t => {
  const base = pack(t);
  const next = pack(t, { sha: NEXT, reverse: true, date: "2025-02-03" });
  let requests = 0;
  const [status, message] = await checkCliVersion([base, next, BASE, NEXT], () => { requests++; });
  assert.equal(status, 0);
  assert.match(message, /unchanged/);
  assert.equal(requests, 0);
  const cli = spawnSync(process.execPath, [CLI, base, next, BASE, NEXT], { encoding: "utf8" });
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /unchanged/);
});

test("member bytes, membership, modes and metadata changes need an available version", async t => {
  const binary = { "compiled.js": Buffer.from([0, 255]) };
  const base = pack(t, { files: binary });
  for (const options of [{}, { files: binary, code: "changed" },
    { files: { "compiled.js": Buffer.from([0, 254]) } },
    { files: binary, mode: { "node.mjs": 0o755 } },
    { files: binary, manifest: { description: "New metadata" } },
  ]) {
    const result = await checkCliVersion([base, pack(t, { ...options, sha: NEXT }), BASE, NEXT], registry());
    assert.equal(result[0], 1);
    assert.match(result[1], /already published/);
  }
});

test("the guard orders versions and allows an existing pending version when it remains unused", async t => {
  const base = pack(t, { version: "0.2.9" });
  for (const [options, evidence, code, message] of [
    [{ version: "0.2.9", code: "changed" }, registry(), 0, /unused/],
    [{ version: "0.2.10" }, registry("0.2.9"), 0, /unused/],
    [{ version: "0.2.10" }, registry("0.2.9", ["0.2.10"]), 1, /already published/],
    [{ version: "0.2.8" }, registry("0.2.1"), 1, /older than the base/],
    [{ version: "0.2.10" }, registry("0.2.11"), 1, /greater than npm latest/],
    [{ version: "0.2.10-beta.10" }, registry("0.2.10-beta.9"), 0, /unused/],
    [{ version: "0.2.10-beta.01" }, registry(), 1, /invalid/],
    [{ version: "0.2.10-beta" }, registry("0.2.10"), 1, /greater than npm latest/],
  ]) {
    const result = await checkCliVersion([base, pack(t, { ...options, sha: NEXT }), BASE, NEXT], evidence);
    assert.equal(result[0], code);
    assert.match(result[1], message);
  }
});

test("unavailable or malformed authoritative metadata is distinct from invalid provenance", async t => {
  const args = [pack(t), pack(t, { sha: NEXT, version: "0.2.2" }), BASE, NEXT];
  for (const read of [() => { throw new Error("private transport detail"); },
    () => new Response("private body", { status: 404 }), () => new Response("invalid"),
    () => Response.json({ name: NAME, versions: {}, "dist-tags": { latest: "0.2.1" } }),
  ]) {
    const [code, message] = await checkCliVersion(args, read);
    assert.equal(code, 2);
    assert.match(message, /^UNVERIFIED/);
    assert.doesNotMatch(message, /private/);
  }
  assert.equal((await checkCliVersion([...args.slice(0, 3), BASE], registry()))[0], 1);
});

test("CI compares exact revisions only in the ordinary pull request Node job", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/validate.yml", import.meta.url), "utf8");
  const node = /^  node:\n([\s\S]+?)(?=^  \w+:$)/m.exec(workflow)?.[1];
  assert.ok(node);
  assert.match(workflow, /^  pull_request:$/m);
  assert.match(workflow, /^permissions:\n  contents: read\n/m);
  assert.doesNotMatch(workflow, /pull_request_target|secrets\.|npm publish|NODE_AUTH_TOKEN/);
  assert.equal([...node.matchAll(/if: github\.event_name == 'pull_request'/g)].length, 4);
  assert.equal([...node.matchAll(/persist-credentials: false/g)].length, 2);
  assert.match(node, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n          path: \.randseed-cli-base/);
  assert.match(node, /CLI_CANDIDATE_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(node, /test "\$\(git rev-parse HEAD\)" = "\$CLI_CANDIDATE_SHA"/);
  assert.match(node, /working-directory: \.randseed-cli-base/);
  assert.match(node, /test "\$\(git rev-parse HEAD\)" = "\$CLI_BASE_SHA"\n          npm ci --ignore-scripts\n          npm run build/);
  assert.match(node, /node scripts\/check-cli-version\.mjs \\\n\s+"\$RUNNER_TEMP\/randseed-cli-base\/randseed-cli\.tgz" \\\n\s+"\$RUNNER_TEMP\/randseed-cli-candidate\/randseed-cli\.tgz" \\\n\s+"\$CLI_BASE_SHA" "\$CLI_CANDIDATE_SHA"/);
  assert.equal([...workflow.matchAll(/node scripts\/check-cli-version\.mjs/g)].length, 1);
});
