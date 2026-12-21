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

test("v19 rejects shell escape literals in all HTML and JavaScript asset types", t => {
  const game = fixture(t);
  game.write("dist/index.html", html);
  for (const extension of ["HTML", "HTM", "JS", "MJS", "CJS"]) {
    for (const pattern of ["window.top", "top.location", "parent.location", "window.parent"]) {
      const asset = `assets/vendor/room-client.${extension}`;
      game.write(`dist/${asset}`, `/* ${pattern.toUpperCase()} */`);
      const fixes = [];
      const check = expectCheck((...args) => checkFrontend(...args, fixes),
        game.root, frontend, "FAIL", "BROWSER_SHELL_ESCAPE");
      assert.ok(check.message.includes(`${asset} contains blocked shell escape pattern "${pattern}"`));
      assert.equal(fixes[0].code, check.code);
      assert.equal(fixes[0].file, `dist/${asset}`);
      assert.match(fixes[0].action, /source or dependency.*rebuild/);
      rmSync(join(game.root, "dist", asset));
    }
  }
});

test("v19 accepts clean output and ignores shell escape text in other asset types", t => {
  const game = fixture(t);
  game.write("dist/index.html", html);
  game.write("dist/assets/app.js", "const url = window.location.href;");
  game.write("dist/assets/app.js.map", "window.parent");
  game.write("dist/assets/script.txt", "top.location");
  expectCheck(checkFrontend, game.root, frontend, "PASS", "FRONTEND_ARTIFACT_READY");
  game.write("dist/index.html", html.replace("</head>", "<script>window.parent</script></head>"));
  expectCheck(checkFrontend, game.root, frontend, "FAIL", "BROWSER_SHELL_ESCAPE");
});

test("browser output rejects v19 server files and forbidden directories", t => {
  const game = fixture(t);
  game.write("dist/index.html", html);
  for (const suffix of ["scripts/start.PY", "plugin.DYLIB", "config.yml"]) {
    game.write(`dist/${suffix}`);
    const check = expectCheck(checkFrontend, game.root, frontend, "FAIL", "BROWSER_UNSUPPORTED_FILE");
    assert.ok(check.message.includes(suffix));
    rmSync(join(game.root, "dist", suffix));
  }
  for (const directory of ["assets/.git", "assets/node_modules"]) {
    mkdirSync(join(game.root, "dist", directory), { recursive: true });
    const check = expectCheck(checkFrontend, game.root, frontend, "FAIL", "BROWSER_UNSUPPORTED_DIRECTORY");
    assert.ok(check.message.includes(directory));
    rmSync(join(game.root, "dist", directory), { recursive: true });
  }
});

test("static staging scans the final v19 overlay and leaves the source intact", t => {
  const game = fixture(t);
  const plan = { ...frontend, manager: null };
  game.write("index.html", html);
  game.write("node_modules/dependency/index.js", "window.parent");
  game.write("scripts/local.sh", "window.parent");
  game.write("source.js.map", "window.parent");
  game.write("dist/vendor/retained.js", "window.parent");
  const check = expectCheck(checkFrontend, game.root, plan, "FAIL", "BROWSER_SHELL_ESCAPE");
  assert.match(check.message, /vendor\/retained\.js/);
  game.write("vendor/retained.js", "const url = window.location.href;");
  // This extension is staged by v19, so its bytes count against the output limit.
  const engine = game.write("game.unityweb");
  truncateSync(engine, 129 * 1024 ** 2);
  expectCheck(checkFrontend, game.root, plan, "FAIL", "FRONTEND_OUTPUT_TOO_LARGE");
  rmSync(engine);
  expectCheck(checkFrontend, game.root, plan, "PASS", "FRONTEND_ARTIFACT_READY");
  assert.deepEqual(readdirSync(join(game.root, "dist")), ["vendor"]);
  game.write("nested/embed.htm", "TOP.LOCATION");
  expectCheck(checkFrontend, game.root, plan, "FAIL", "BROWSER_SHELL_ESCAPE");
});

test("shell escape diagnostics expose safe names and canonical patterns only", t => {
  const game = fixture(t);
  game.write("dist/index.html", html);
  game.write("dist/assets/bad\nprivate.js", "/* secret-value WINDOW.PARENT window.top */");
  const fixes = [];
  const check = expectCheck((...args) => checkFrontend(...args, fixes),
    game.root, frontend, "FAIL", "BROWSER_SHELL_ESCAPE");
  assert.match(check.message, /contains blocked shell escape pattern "window\.top"/);
  assert.equal(fixes[0].file, "(browser output)");
  assert.doesNotMatch(JSON.stringify({ check, fixes }), /secret-value|private\.js|WINDOW\.PARENT/);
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
