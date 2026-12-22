import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { inspectQuality } from "../bin/quality-plan.mjs";
import { runScenario } from "../bin/quality-run.mjs";

const id = "cold-start";
const file = `test/randseed/${id}.test.mjs`;
const privateValue = "synthetic-private-value";

function fixture(t, source) {
  const root = mkdtempSync(join(tmpdir(), "randseed-scenario-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "test", "randseed"), { recursive: true });
  writeFileSync(join(root, "randseed.quality.json"),
    JSON.stringify({ version: 1, capabilities: ["persistence"], scenarios: [id] }));
  const update = text => writeFileSync(join(root, file), text);
  update(source);
  const report = { checks: [], fixes: [] };
  const quality = inspectQuality(root, report);
  return {
    root, update,
    run(status, codes, assertions, timeout) {
      runScenario(root, quality, id, report, timeout);
      const check = report.checks.at(-1);
      const code = check?.code;
      assert.ok([codes].flat().map(value => `QUALITY_SCENARIO_${value}`).includes(code), code);
      assert.deepEqual({ ...check, message: undefined },
        { stage: "quality", group: id, file, status, code, assertions, message: undefined });
      assert.doesNotMatch(JSON.stringify(report), /synthetic-private-value/);
      assert.equal(readdirSync(root).some(name => name.startsWith(".randseed-scenario-")), false);
      if (status === "PASS") assert.deepEqual(report.fixes, []);
      else {
        const fix = report.fixes.at(-1);
        assert.equal(fix.code, code);
        assert.equal(fix.file, file);
        assert.equal(fix.kind, status === "FAIL" ? "error" : "warning");
        assert.ok(fix.action);
      }
    },
  };
}

test("a completed scenario counts strict assertions and receives only synthetic environment settings", t => {
  const variable = "RANDSEED_FIXTURE_TOKEN";
  const previous = process.env[variable];
  t.after(() => {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
  });
  process.env[variable] = privateValue;
  const game = fixture(t, `
    export default async ({ assert, capabilities }) => {
      await Promise.resolve();
      assert.deepEqual(capabilities, ["persistence"]);
      assert.equal(process.env[${JSON.stringify(variable)}], undefined);
      assert.ok(process.env.HOME.startsWith(process.cwd()));
      assert.equal(process.env.RANDSEED_GAME_ID, "local-game");
      console.log(${JSON.stringify(privateValue)});
    };
  `);
  game.run("PASS", "PASSED", 4);
});

test("game assertions may use kit helpers and import the unused sample adapter", t => {
  const game = fixture(t, `
    import "../../adapter.mjs";
    import { deferred } from "../../kit.mjs";
    import { score } from "../../game.mjs";
    export default async ({ assert }) => {
      const saved = deferred();
      saved.resolve(6);
      assert.equal(score(await saved.promise, 2), 10);
    };
  `);
  for (const fileName of ["adapter.mjs", "kit.mjs"]) {
    copyFileSync(new URL(`../../protocol/quality/${fileName}`, import.meta.url), join(game.root, fileName));
  }
  writeFileSync(join(game.root, "game.mjs"), "export const score = (previous, bonus) => previous + bonus * 2;");
  game.run("PASS", "PASSED", 1);
});

const cases = [
  ["counted assertion required", "export default () => {};", "UNVERIFIED", "NO_ASSERTIONS", 0],
  ["explicit skip", "export default ({skip, assert}) => { assert.ok(true); skip(); };", "UNVERIFIED", "SKIPPED", 1],
  ["no default function", "export default {};", "UNVERIFIED", "UNLOADABLE", 0],
  ["malformed scenario", "export default =;", "UNVERIFIED", "UNLOADABLE", 0],
  ["strict equality", 'export default ({assert}) => assert.equal(1, "1");', "FAIL", "FAILED", 0],
  ["caught assertion failure", `export default ({assert, skip}) => {
    try { assert.deepEqual({}, [], ${JSON.stringify(privateValue)}); } catch {}
    assert.ok(true);
    skip();
  };`, "FAIL", "FAILED", 1],
  ["thrown scenario error", `export default () => { throw new Error(${JSON.stringify(privateValue)}); };`,
    "FAIL", "FAILED", 0],
  ["stdout cannot substitute for evidence", `export default () => {
    console.log("pass:999");
    console.error(${JSON.stringify(privateValue)});
  };`, "UNVERIFIED", "NO_ASSERTIONS", 0],
  ["premature clean exit", "export default ({assert}) => { assert.ok(true); process.exit(0); };",
    "UNVERIFIED", "INCOMPLETE", 0],
  ["no completion", "export default async ({assert}) => { assert.ok(true); await new Promise(() => {}); };",
    "UNVERIFIED", ["TIMEOUT", "INCOMPLETE"], 0, 750],
];
for (const [name, source, status, code, assertions, timeout] of cases) {
  test(name, t => fixture(t, source).run(status, code, assertions, timeout));
}

test("stops a scenario that runs past the deadline", t => {
  fixture(t, "export default () => { for (;;) {} };").run("UNVERIFIED", "TIMEOUT", 0, 250);
});

test("does not execute a replaced scenario", t => {
  const game = fixture(t, "export default ({assert}) => assert.ok(true);");
  game.update("import {writeFileSync} from 'node:fs'; writeFileSync('unexpected', ''); export default () => {};");
  game.run("UNVERIFIED", "CHANGED", 0);
  assert.equal(existsSync(join(game.root, "unexpected")), false);
});

test("cleans up leftover processes in the scenario group", { skip: process.platform !== "linux" }, async t => {
  const game = fixture(t, `
    import { spawn } from "node:child_process";
    import { once } from "node:events";
    import { writeFileSync } from "node:fs";

    export default async ({ assert }) => {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      await once(child, "spawn");
      child.unref();
      writeFileSync("child-pid", String(child.pid));
      assert.ok(child.pid > 0);
    };
  `);
  game.run("PASS", "PASSED", 1);
  const pid = Number(readFileSync(join(game.root, "child-pid"), "utf8"));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const info = readFileSync(`/proc/${pid}/stat`, "utf8");
      if (info.slice(info.lastIndexOf(")") + 2).startsWith("Z ")) return;
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    await delay(25);
  }
  assert.fail("The scenario left a running child process.");
});
