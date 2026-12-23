import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const { profiles } = JSON.parse(readFileSync(new URL("../../protocol/gameplay-cases.json", import.meta.url)));
const config = "randseed.gameplay.json";
const scenario = "test/randseed/clock.test.mjs";
const buildOnly = { skip: !(process.platform === "linux" && /^(22|24)\./.test(process.versions.node)) };
const manifest = { title: "Fixture", version: "1.0.0", minPlayers: 1, maxPlayers: 2, tickRateHz: 1, persistentTable: false };
const privateGuard = "synthetic-private-guard";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "randseed-gameplay-cli-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  function write(path, content) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  write(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  write("index.html", "<html><head></head><body>Fixture</body></html>");
  return {
    cwd, write,
    commit() {
      git("init", "--quiet");
      git("add", "-A");
      git("-c", "user.name=Quality Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
        "commit", "-qm", "Trusted gameplay fixture");
    },
    check(expectedExit, code, ...flags) {
      const result = spawnSync(process.execPath, [cli, "preflight", ...flags], { cwd, encoding: "utf8" });
      assert.equal(result.stderr, "");
      assert.equal(result.status, expectedExit, result.stdout);
      assert.doesNotMatch(result.stdout, /synthetic-private-guard/);
      if (!flags.includes("--json")) return assert.match(result.stdout, new RegExp(code));
      const report = JSON.parse(result.stdout);
      assert.deepEqual(report.checks.filter(check => check.group === "gameplay").map(check => check.code), code ? [code] : []);
      return report;
    },
  };
}

function sample(game, profile, options = {}) {
  const { config: gameplay, manifest: guards, examples } = profile;
  game.write(config, gameplay);
  game.write("randseed.quality.json", { version: 1, capabilities: [], scenarios: ["clock"] });
  game.write("game.mjs", `
    export const readManifest = () => (${JSON.stringify(options.manifest ?? { ...manifest, ...guards })});
    export const actions = ${JSON.stringify(options.actions ?? examples)};
    export const dispatch = (action, send) => send(action.name, action.data);
  `);
  game.write(scenario, `
    import { actions, readManifest, dispatch } from "../../game.mjs";
    ${options.claim ? 'import { claim, claims } from "../../claim.mjs";' : ""}
    export default ({ assert, gameplay, skip }) => {
      gameplay.checkManifest(readManifest());
      for (const action of actions) {
        let sent = false;
        dispatch(action, (name, data) => {
          gameplay.checkAction(name, data, action.guard);
          sent = true;
        });
        ${options.noAssertions ? "" : "assert.equal(sent, true);"}
      }
      ${options.claim ?? ""}
      ${options.skip ? "skip();" : ""}
      ${options.sample ? 'globalThis[Symbol.for("randseed.quality.sample-adapter")] = true;' : ""}
    };
  `);
}

test("legacy is unchanged and read-only leaves runtime evidence unverified without executing code", t => {
  const game = fixture(t);
  game.check(0, undefined, "--read-only", "--json");
  sample(game, profiles[0]);
  game.write(scenario, 'import {writeFileSync} from "node:fs"; writeFileSync("ran", ""); export default () => {};');
  game.check(2, "GAMEPLAY_EVIDENCE_MISSING", "--read-only", "--json");
  game.check(2, "GAMEPLAY_EVIDENCE_MISSING", "--read-only");
  assert.equal(existsSync(join(game.cwd, "ran")), false);
});

test("invalid mode and a symbolic profile are rejected", buildOnly, t => {
  const game = fixture(t);
  game.write(config, { gameplayMode: privateGuard });
  game.commit();
  game.check(1, "GAMEPLAY_CONFIG_INVALID", "--json");
  game.check(1, "GAMEPLAY_CONFIG_INVALID", "--read-only", "--json");
  rmSync(join(game.cwd, config));
  symlinkSync("index.html", join(game.cwd, config));
  game.commit();
  game.check(1, "GAMEPLAY_CONFIG_INVALID", "--json");
  game.check(1, "GAMEPLAY_CONFIG_INVALID", "--read-only", "--json");
});

test("build cannot use an uncommitted scenario", buildOnly, t => {
  const game = fixture(t);
  game.write(config, profiles[0].config);
  game.commit();
  sample(game, profiles[0]);
  game.check(2, "GAMEPLAY_EVIDENCE_MISSING", "--json");
});

for (const profile of profiles) {
  test(`trusted build checks ${profile.config.gameplayMode} manifest and observed sends`, buildOnly, t => {
    const game = fixture(t);
    sample(game, profile);
    game.commit();
    const report = game.check(0, "GAMEPLAY_LOCAL_MATCH", "--json");
    assert.ok(report.checks.some(check =>
      check.code === "QUALITY_SCENARIO_PASSED" && check.assertions === profile.examples.length));
  });
}

test("the opted-in clock scenario keeps an unrelated legacy claim on its existing path", buildOnly, t => {
  const game = fixture(t);
  game.write("claim.mjs", `
    export const claims = [];
    export function claim(request, authoritative) {
      if (!authoritative.eligible || claims.some(item => item.requestId === request.requestId)) return false;
      claims.push(request);
      return true;
    }
  `);
  sample(game, profiles[0], { claim: `
    const request = { type: "claim", requestId: "synthetic-claim-request", amount: 4 };
    assert.equal(claim(request, { eligible: false }), false);
    assert.equal(claim(request, { eligible: true }), true);
    assert.equal(claim(request, { eligible: true }), false);
    assert.deepEqual(claims, [request]);
  ` });
  game.commit();
  game.check(0, "GAMEPLAY_LOCAL_MATCH", "--json");
});

const [state, realtime] = profiles;
const mismatches = [
  ["partial coverage", state, { actions: state.examples.slice(0, 1) }, 2, "GAMEPLAY_EVIDENCE_MISSING"],
  ["skipped test", state, { skip: true }, 2, "GAMEPLAY_EVIDENCE_MISSING"],
  ["no counted assertions", state, { noAssertions: true }, 2, "GAMEPLAY_EVIDENCE_MISSING"],
  ["sample only", state, { sample: true }, 2, "GAMEPLAY_EVIDENCE_MISSING"],
  ["empty manifest", realtime, { manifest: {} }, 1, "GAMEPLAY_MANIFEST_MISMATCH"],
  ["legacy guard list", state, { manifest: { ...manifest, guardedHumanActions: ["move", "join_seat"] } }, 1, "GAMEPLAY_MANIFEST_MISMATCH"],
  ["type without action", state, { actions: [{ name: "move", data: { type: "move", actionGuard: privateGuard }, guard: privateGuard }] }, 1, "GAMEPLAY_ACTION_MISMATCH"],
  ["wrong guard despite successful assertion", state, {
    actions: [{ name: "move", data: { action: "move", actionGuard: privateGuard }, guard: "current-guard" }],
  }, 1, "GAMEPLAY_ACTION_MISMATCH"],
];
for (const [name, profile, options, status, code] of mismatches) {
  test(`trusted build reports ${name}`, buildOnly, t => {
    const game = fixture(t);
    sample(game, profile, options);
    game.commit();
    const report = game.check(status, code, "--json");
    assert.ok(report.fixes.some(fix => fix.code === code && /manifest|action|scenario/i.test(fix.action)));
  });
}
