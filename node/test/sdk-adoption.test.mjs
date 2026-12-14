import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../protocol/sdk-adoption.mjs", import.meta.url));
const marker = "randseed-single-player-agent";

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), "randseed-adoption-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return {
    directory,
    write(path, contents) {
      const file = join(directory, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, contents);
    },
    run(args = [], env = {}) {
      const result = spawnSync(process.execPath, [cli, ...args], {
        cwd: directory, encoding: "utf8", env: { ...process.env, ...env },
      });
      if (result.error) throw result.error;
      return result;
    },
    report(args, env) {
      const { status, stdout, stderr } = this.run(args, env);
      assert.equal(status, 0, stderr);
      assert.equal(stderr, "");
      return JSON.parse(stdout);
    },
  };
}

function mark(report, id) {
  return report.items.find(item => item.id === id).mark;
}

function data(mark, evidence = []) {
  return { mark, evidence, applicability: "UNVERIFIED", host: "UNVERIFIED" };
}

test("static games use the v18 marks and only explicitly supplied browser artifacts", t => {
  const game = workspace(t);
  game.write("src/game.ts", "const runtime = new RuntimeClient(); runtime.connect(); runtime.storage.getProgress();");
  game.write("dist/game.mjs", `throw new Error("${marker}");`);
  const report = game.report([], {
    BUILD_DIR: "dist", DEPLOYMENT_ID: "local-deployment", GAME_ID: "local-game",
    COMMIT_SHA: "local-commit", GAME_DATA_STORE_ENABLED: "true",
  });
  assert.deepEqual(Object.keys(report).sort(), ["fullstack", "gameData", "items", "sourceSha256", "workflowVersion"]);
  assert.equal(report.workflowVersion, 18);
  const generated = readFileSync(new URL("../../protocol/sdk-adoption.generated.cjs", import.meta.url), "utf8");
  const scanner = generated.slice(generated.indexOf("const fs ="), generated.indexOf("\nmodule.exports = {")).trimEnd() + "\n";
  assert.equal(report.sourceSha256, createHash("sha256").update(scanner).digest("hex"));
  // SHA-256 of the reviewed Gamecreator v18 sdk_adoption_report body, deindented with one final LF.
  assert.equal(report.sourceSha256, "d668f0052f17ea40b9dcc5e1b5ac5ecf5faaecb57e0155103d0faaa5fc024724");
  assert.equal(report.fullstack, false);
  assert.equal(report.items.length, 13);
  assert.equal(mark(report, "browser.runtime_handshake"), "detected");
  assert.equal(mark(report, "browser.save_read"), "detected");
  assert.equal(mark(report, "server.lifecycle"), "not_applicable");
  assert.equal(mark(report, "browser.agent_sdk"), "not_verifiable");
  assert.deepEqual(report.gameData, data("not_applicable"));

  assert.equal(mark(game.report(["--build-dir", "missing"]), "browser.agent_sdk"), "not_verifiable");
  assert.equal(mark(game.report(["--build-dir", "dist"]), "browser.agent_sdk"), "detected");
  game.write("dist/game.mjs", "const ordinaryBundle = true;");
  assert.equal(mark(game.report(["--build-dir", "dist"]), "browser.agent_sdk"), "not_detected");
});

test("full-stack games surface independent Node and Rust data evidence without running game code", t => {
  const game = workspace(t);
  game.write("randseed.fullstack.json", '{"backend":{"runtime":"nodejs-22","entrypoint":"server.mjs"}}');
  game.write("server.mjs", "throw new Error('Do not execute');\nconst server = new GameServer();\nawait platform.data.get('players', 'p');");
  game.write("src/lib.rs", "async fn load() { let data = platform.data(); }");
  game.write("tests/fixture.ts", "platform.data.test();");
  game.write("examples/fixture.rs", "platform.data().get();");
  game.write(".github/workflows/randseed-deploy.yml", "platform.data");
  const report = game.report([], { GAME_DATA_STORE_ENABLED: "true" });
  assert.equal(report.fullstack, true);
  assert.equal(mark(report, "server.lifecycle"), "detected");
  assert.deepEqual({ ...report.gameData, evidence: [...report.gameData.evidence].sort() },
    data("detected", ["server.mjs", "src/lib.rs"]));
});

test("missing, unmatched, and incomplete sources stay distinguishable", t => {
  const game = workspace(t);
  game.write("randseed.fullstack.json", '{"backend":{"runtime":"nodejs-22"}}');
  assert.deepEqual(game.report().gameData, data("not_verifiable"));
  game.write("server.ts", "platform.kv.get('player');\nconst manifest = { persistentTable: true };");
  assert.deepEqual(game.report().gameData, data("not_detected"));
  game.write("oversized.ts", Buffer.alloc(1024 * 1024 + 1));
  assert.deepEqual(game.report().gameData, data("not_verifiable"));
});

test("invalid arguments and manifests produce only fixed diagnostics", t => {
  const game = workspace(t);
  for (const args of [["--unknown-secret"], ["--build-dir"], ["--build-dir", "../invalid-secret"]]) {
    const result = game.run(args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /secret/);
  }
  game.write("randseed.fullstack.json", '{"backend":"private-secret"}');
  const result = game.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /regular JSON file with a backend object/);
  assert.doesNotMatch(result.stderr, /private-secret/);
});

test("symbolic links are rejected in build directory paths and the full-stack manifest", t => {
  const game = workspace(t);
  const outside = workspace(t);
  outside.write("dist/game.mjs", marker);
  outside.write("randseed.fullstack.json", '{"backend":{}}');
  const alias = join(game.directory, "alias");
  symlinkSync(outside.directory, alias, "junction");
  const artifact = game.run(["--build-dir", "alias/dist"]);
  assert.equal(artifact.status, 1);
  assert.match(artifact.stderr, /without symbolic links/);

  const manifest = join(game.directory, "randseed.fullstack.json");
  symlinkSync(join(outside.directory, "randseed.fullstack.json"), manifest, "file");
  const config = game.run();
  assert.equal(config.status, 1);
  assert.equal(config.stdout, "");
  assert.match(config.stderr, /regular JSON file with a backend object/);
});
