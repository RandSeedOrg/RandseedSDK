import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const syncScript = new URL("../../scripts/sync-sdk-adoption.mjs", import.meta.url);
const scanner = [
  "const fs = require('fs');",
  "throw new Error('scanner must not execute');",
  "",
  "function makeReport() {",
  "  return { fixture: 'original' };",
  "}",
  "",
].join("\n");

function template(body = scanner, version = 18) {
  return [
    `# randseed-workflow-version: ${version}`,
    "jobs:",
    "  report:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: Previous step",
    "        run: |",
    "          node <<'NODE'",
    "          throw new Error('previous-step sentinel');",
    "          NODE",
    "      - name: Generate adoption report",
    "        id: sdk_adoption_report",
    "        run: |",
    "          node <<'NODE'",
    ...body.trimEnd().split("\n").map(line => line ? "          " + line : ""),
    "          try {",
    "            let fullstack = false;",
    "            throw new Error('entrypoint sentinel');",
    "          } catch (error) {}",
    "          NODE",
    "      - name: Next step",
    "        run: |",
    "          node <<'NODE'",
    "          throw new Error('next-step sentinel');",
    "          NODE",
    "",
  ].join("\n");
}

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), "randseed-sync-adoption-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const script = join(directory, "scripts", "sync-sdk-adoption.mjs");
  const templatePath = join(directory, "randseed-deploy.yml");
  const output = join(directory, "protocol", "sdk-adoption.generated.cjs");
  mkdirSync(join(directory, "scripts"));
  mkdirSync(join(directory, "protocol"));
  copyFileSync(syncScript, script);
  return {
    run(mode, input) {
      writeFileSync(templatePath, input);
      const result = spawnSync(process.execPath, [script, mode, templatePath], {
        cwd: directory, encoding: "utf8",
      });
      if (result.error) throw result.error;
      return result;
    },
    read() {
      return readFileSync(output);
    },
  };
}

function assertSuccess({ status, stderr }) {
  assert.equal(status, 0, stderr);
  assert.equal(stderr, "");
}

function assertScanner(output, expectedBody) {
  const generated = output.toString("utf8");
  const bodyStart = generated.indexOf("\n\n") + 2;
  const exportsStart = generated.indexOf("\nmodule.exports = {");
  assert.equal(generated.slice(bodyStart, exportsStart), expectedBody);
  assert.doesNotMatch(generated, /(?:previous-step|entrypoint|next-step) sentinel/);
  assert.match(generated, /^  workflowVersion: 18,$/m);
  const digest = createHash("sha256").update(expectedBody).digest("hex");
  assert.match(generated, new RegExp(`^  sourceSha256: "${digest}",$`, "m"));
}

test("sync extracts the v18 scanner and normalizes LF and CRLF templates", t => {
  const sync = workspace(t);
  const lf = template();
  assertSuccess(sync.run("--write", lf));
  const generated = sync.read();
  assertScanner(generated, scanner);
  assertSuccess(sync.run("--check", lf));

  const crlf = lf.replaceAll("\n", "\r\n");
  assertSuccess(sync.run("--check", crlf));
  assertSuccess(sync.run("--write", crlf));
  assert.deepEqual(sync.read(), generated);
});

test("sync detects drift without writing and refreshes the output on request", t => {
  const sync = workspace(t);
  assertSuccess(sync.run("--write", template()));
  const original = sync.read();
  const updated = scanner.replace("'original'", "'updated'");
  const changedTemplate = template(updated);

  const { status, stderr } = sync.run("--check", changedTemplate);
  assert.equal(status, 1);
  assert.match(stderr, /differs from the reviewed Gamecreator workflow/);
  assert.deepEqual(sync.read(), original);

  assertSuccess(sync.run("--write", changedTemplate));
  assertScanner(sync.read(), updated);
  assertSuccess(sync.run("--check", changedTemplate));
});

test("sync rejects unsupported versions and malformed scanner boundaries without replacing output", t => {
  const sync = workspace(t);
  assertSuccess(sync.run("--write", template()));
  const original = sync.read();

  const wrongVersion = sync.run("--write", template(scanner, 17));
  assert.equal(wrongVersion.status, 1);
  assert.match(wrongVersion.stderr, /Expected the reviewed Gamecreator workflow version 18/);
  assert.deepEqual(sync.read(), original);

  const malformed = template(scanner.replace("require('fs')", "require('node:fs')"));
  const wrongBoundary = sync.run("--write", malformed);
  assert.equal(wrongBoundary.status, 1);
  assert.match(wrongBoundary.stderr, /The Gamecreator scanner boundaries changed/);
  assert.deepEqual(sync.read(), original);
});
