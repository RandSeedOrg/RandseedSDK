import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkFrontend, checkPackage } from "../bin/deploy-artifacts.mjs";

const frontend = { frontend: "dist", manager: "npm" };
const backend = { backend: { runtime: "nodejs-24", entrypoint: "app/server.mjs", port: 8080 } };
const html = "<!doctype html><html><head><title>Game</title></head></html>";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-artifacts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    root,
    write(path, data = "") {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
      return file;
    },
  };
}

function expectCheck(check, root, plan, status, code) {
  const checks = [];
  assert.equal(check(root, plan, checks), status === "PASS" || status === "N/A");
  assert.equal(checks.length, 1);
  assert.equal(checks[0].status, status);
  assert.equal(checks[0].code, code);
  assert.ok(!JSON.stringify(checks).includes(root));
  return checks[0];
}

test("frontend output follows v19 build and staging selection", t => {
  const game = fixture(t);
  game.write("index.html", html);
  expectCheck(checkFrontend, game.root, frontend, "FAIL", "FRONTEND_INDEX_MISSING");
  truncateSync(game.write(".local-cache/ignored.js"), 17 * 1024 ** 2);
  expectCheck(checkFrontend, game.root, { ...frontend, manager: null }, "PASS", "FRONTEND_ARTIFACT_READY");
  game.write("dist/index.html", html);
  expectCheck(checkFrontend, game.root, frontend, "PASS", "FRONTEND_ARTIFACT_READY");
  game.write("dist/index.html");
  expectCheck(checkFrontend, game.root, { ...frontend, manager: null }, "FAIL", "INDEX_HTML_HEAD_REQUIRED");
});

test("frontend rejects reserved metadata and oversized HTML and JavaScript", t => {
  const game = fixture(t);
  game.write("dist/index.html", html.replace("</head>", '<meta name="randseed-game-id"></head>'));
  expectCheck(checkFrontend, game.root, frontend, "FAIL", "INDEX_HTML_RESERVED_META");
  game.write("dist/index.html", html);
  truncateSync(game.write("dist/index.html", html), 16 * 1024 ** 2);
  expectCheck(checkFrontend, game.root, frontend, "FAIL", "FRONTEND_FILE_TOO_LARGE");
  game.write("dist/index.html", html);
  truncateSync(game.write("dist/assets/oversize.MJS"), 16 * 1024 ** 2 + 1);
  expectCheck(checkFrontend, game.root, frontend, "FAIL", "FRONTEND_FILE_TOO_LARGE");
});

test("artifact checks refuse paths through a symbolic link", t => {
  const game = fixture(t);
  const other = fixture(t);
  other.write("index.html", html);
  other.write("app/server.mjs", "export default {}");
  symlinkSync(other.root, join(game.root, "dist"), "junction");
  symlinkSync(other.root, join(game.root, "build"), "junction");
  expectCheck(checkFrontend, game.root, frontend, "FAIL", "ARTIFACT_PATH_UNSAFE");
  expectCheck(checkPackage, game.root, backend, "FAIL", "ARTIFACT_PATH_UNSAFE");
});

test("backend requires an entrypoint only in full-stack mode and explains the optional hook", t => {
  const game = fixture(t);
  expectCheck(checkPackage, game.root, { backend: null }, "N/A", "PACKAGE_STATIC_GAME");
  const missing = expectCheck(checkPackage, game.root, backend, "FAIL", "PACKAGE_ENTRYPOINT_MISSING");
  assert.match(missing.message, /build:room.*build:backend-bundle/);
});

test("package validates the v19 release candidate and removes the temporary archive", t => {
  const game = fixture(t);
  game.write("target/release/server.mjs", "export default {}");
  expectCheck(checkPackage, game.root, backend, "PASS", "PACKAGE_ARCHIVE_READY");
  assert.deepEqual(readdirSync(game.root), ["target"]);
  // The first regular candidate wins before the fallback in target/release.
  game.write("build/app/server.mjs");
  expectCheck(checkPackage, game.root, backend, "FAIL", "PACKAGE_ENTRYPOINT_SIZE_INVALID");
  game.write("app/server.mjs", "export const ready = true");
  expectCheck(checkPackage, game.root, backend, "PASS", "PACKAGE_ARCHIVE_READY");
  assert.deepEqual(readdirSync(game.root).sort(), ["app", "build", "target"]);
});

test("package rejects oversized entrypoints before copying them", t => {
  const game = fixture(t);
  truncateSync(game.write("dist/app/server.mjs"), 512 * 1024 ** 2);
  expectCheck(checkPackage, game.root, backend, "FAIL", "PACKAGE_ENTRYPOINT_SIZE_INVALID");
  assert.deepEqual(readdirSync(game.root), ["dist"]);
});
