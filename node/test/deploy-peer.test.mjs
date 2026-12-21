import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { peerFix } from "../bin/deploy-peer.mjs";

const chessManifest = { private: true, dependencies: { vite: "^8.3.0" }, devDependencies: { esbuild: "^0.25.0" } };

// A bounded portion of the npm diagnostic from the original Chess export.
const chessEvidence = `While resolving: vite@8.4.4
Found: esbuild@0.25.12
node_modules/esbuild
  dev esbuild@"^0.25.0" from the root project

Could not resolve dependency:
peerOptional esbuild@"^0.27.0 || ^0.28.0" from vite@8.4.4
node_modules/vite
  vite@"^8.3.0" from the root project

Conflicting peer dependency: esbuild@0.28.2
node_modules/esbuild
  peerOptional esbuild@"^0.27.0 || ^0.28.0" from vite@8.4.4`;

function makeProject(t, manifest = chessManifest) {
  const root = mkdtempSync(join(tmpdir(), "randseed-peer-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
  return root;
}

test("reports the exact dependency field and observed compatible replacement from npm", t => {
  const root = makeProject(t);
  for (const prefix of ["", "npm error", "npm ERR!"]) {
    const output = chessEvidence.split("\n").map(line => `${prefix} ${line}`).join("\r\n");
    const fix = peerFix(root, output);
    assert.deepEqual(fix, {
      kind: "error",
      code: "NPM_PEER_CONFLICT",
      file: "package.json",
      field: "devDependencies.esbuild",
      current: "^0.25.0",
      required: "^0.27.0 || ^0.28.0",
      suggested: "0.28.2",
      reason: "vite@8.4.4 requires esbuild in this range. npm resolved esbuild@0.25.12.",
      action: "Set the dependency to a compatible version and refresh the npm lockfile.",
    });
  }
});

test("supports other direct dependencies and requires an actual compatible candidate", t => {
  const root = makeProject(t, { dependencies: { renderer: "~1.2.0", plugin: "^5.0.0" } });
  const base = `Found: renderer@1.2.4
Could not resolve dependency:
peer renderer@"~2.3.0" from plugin@5.1.0`;
  for (const candidate of ["", "\nConflicting peer dependency: renderer@2.4.0"]) {
    const fix = peerFix(root, base + candidate);
    assert.equal(fix.field, "dependencies.renderer");
    assert.equal(fix.required, "~2.3.0");
    assert.equal(fix.suggested, undefined);
  }
  assert.equal(peerFix(root, base + "\nConflicting peer dependency: renderer@2.3.2").suggested, "2.3.2");
});

test("falls back on unsupported, ambiguous or unsafe diagnostics without exposing their text", t => {
  const root = makeProject(t);
  const unsafe = "private-token:/home/runner/.npm";
  const expected = peerFix(root, "ERESOLVE");
  for (const output of [
    chessEvidence.replace("esbuild@", "@private/esbuild@"),
    chessEvidence.replace("^0.27.0 || ^0.28.0", unsafe),
    chessEvidence.replace("Conflicting peer dependency: esbuild", "Conflicting peer dependency: another"),
    chessEvidence.replace("from vite@8.4.4", "from transitive@8.4.4"),
    chessEvidence.replace("esbuild@0.25.12", "esbuild@0.28.1"),
    chessEvidence.replace("Could not resolve dependency:", "Other error:"),
    chessEvidence + "\nFound: esbuild@0.25.6",
    chessEvidence + "\nConflicting peer dependency: esbuild@0.28.3",
    chessEvidence + "\n" + "x".repeat(128 * 1024),
  ]) assert.deepEqual(peerFix(root, output), expected);
  assert.equal(expected.field, undefined);
  assert.doesNotMatch(JSON.stringify(expected), /esbuild|vite|private-token|runner/);
  assert.doesNotMatch(JSON.stringify(peerFix(root, chessEvidence + "\n" + unsafe)), /private-token|runner/);
});

test("requires a unique direct declaration and skips non-regular manifests", t => {
  const root = makeProject(t, {
    ...chessManifest,
    dependencies: { ...chessManifest.dependencies, esbuild: "^0.25.0" },
  });
  assert.equal(peerFix(root, chessEvidence).field, undefined);
  const manifest = join(root, "package.json");
  const external = makeProject(t);
  rmSync(manifest);
  symlinkSync(join(external, "package.json"), manifest);
  assert.equal(peerFix(root, chessEvidence).field, undefined);
});

test("keeps replacement suggestions within the supported stable range bounds", t => {
  const root = makeProject(t, { dependencies: { renderer: "0.0.1", plugin: "5.0.0" } });
  const cases = [
    ["^0.0.2", "0.0.3", undefined],
    ["^0.0.2", "0.0.2", "0.0.2"],
    ["^1.2.0", "1.3.0", "1.3.0"],
    ["^1.2.0", "2.0.0", undefined],
    ["1.2.1", "1.2.2", undefined],
  ];
  for (const [required, candidate, suggested] of cases) {
    const output = `Found: renderer@0.0.1
Could not resolve dependency:
peer renderer@"${required}" from plugin@5.0.0
Conflicting peer dependency: renderer@${candidate}`;
    const fix = peerFix(root, output);
    assert.equal(fix.required, required);
    assert.equal(fix.suggested, suggested);
  }
});
