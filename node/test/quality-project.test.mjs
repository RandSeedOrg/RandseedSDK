import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/randseed.mjs", import.meta.url));
const BUILD = { skip: !(process.platform === "linux" && /^(?:22|24)\./.test(process.versions.node)) };
const PRIVATE = "synthetic-round-result-marker";
const STATS = `
export function correctGuesses(rounds) {
  const unique = new Map(rounds.map(round => [round.id, round]));
  return [...unique.values()].filter(round => round.guess === round.answer).length;
}
`;
const PAGE = `<!doctype html><html lang="en"><head><title>Pick the shape</title></head><body>
<h1>Pick the shape</h1>
<p id="target"></p><button id="circle">Circle</button><button id="square">Square</button>
<p>Correct guesses <output id="score">0</output></p>
<script type="module">
import { correctGuesses } from "./rounds.mjs";
const shapes = ["circle", "square"];
const rounds = [];
let answer;
function next() {
  answer = shapes[Math.floor(Math.random() * shapes.length)];
  document.querySelector("#target").textContent = "Select the " + answer;
}
function guess(shape) {
  rounds.push({ id: rounds.length, guess: shape, answer });
  document.querySelector("#score").textContent = correctGuesses(rounds);
  next();
}
for (const shape of shapes) {
  document.getElementById(shape).addEventListener("click", () => guess(shape));
}
next();
</script></body></html>`;
const SCENARIO = `
import { correctGuesses } from "../../dist/rounds.mjs";
export default function ({ assert }) {
  const rounds = Array.from({ length: 120 }, (_, id) =>
    ({ id, answer: "circle", guess: id % 5 ? "circle" : "square" }));
  assert.equal(correctGuesses([]), 0);
  assert.equal(correctGuesses(rounds), 96);
  const paged = [...rounds.slice(0, 100), ...rounds.slice(99)];
  assert.equal(correctGuesses(paged), 96, "${PRIVATE}");
}
`;

function project(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-quality-project-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function save(path, contents) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
  function git(...args) {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return result.stdout.trim();
  }
  git("init", "--quiet");
  save(".github/workflows/randseed-deploy.yml", "# randseed-workflow-version: 19\n");
  save("dist/index.html", PAGE);
  save("dist/rounds.mjs", STATS);
  return {
    save,
    commit(label) {
      git("add", "-A");
      git("-c", "user.name=Quality Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", label);
      return git("rev-parse", "HEAD");
    },
    run(status, ...flags) {
      const result = spawnSync(process.execPath, [CLI, "preflight", "--json", ...flags],
        { cwd: root, encoding: "utf8", timeout: 20_000 });
      assert.equal(result.status, status, result.error?.message ?? result.stdout);
      assert.equal(result.stderr, "");
      assert.doesNotMatch(result.stdout, new RegExp(PRIVATE));
      return JSON.parse(result.stdout);
    },
  };
}

function evidence(t, label, report, code) {
  const check = report.checks.find(item => item.code === code);
  assert.ok(check, code);
  t.diagnostic(JSON.stringify({
    label, scope: report.scope, revision: report.revision,
    code, status: check.status, assertions: check.assertions,
  }));
  return check;
}

test("a new static game verifies real game logic, detects a regression and passes after repair", BUILD, t => {
  const game = project(t);
  const path = "test/randseed/assets.test.mjs";
  game.save("randseed.quality.json", JSON.stringify({ version: 1, capabilities: ["statistics"], scenarios: ["assets"] }));
  game.commit("Declare the game quality plan");
  evidence(t, "missing", game.run(2, "--read-only"), "QUALITY_SCENARIO_UNAVAILABLE");
  game.save(path, SCENARIO);
  const healthyRevision = game.commit("Exercise game logic with overlapping history pages");
  evidence(t, "inspect", game.run(2, "--read-only"), "QUALITY_SCENARIO_NOT_RUN");
  const healthy = game.run(0);
  assert.equal(healthy.revision, healthyRevision);
  assert.equal(evidence(t, "healthy", healthy, "QUALITY_SCENARIO_PASSED").assertions, 3);
  assert.ok(!healthy.fixes.some(fix => fix.code === "QUALITY_ROOM_REVIEW"));

  game.save("dist/rounds.mjs", STATS.replace("[...unique.values()]", "rounds"));
  const faultRevision = game.commit("Introduce a duplicate score regression");
  const fault = game.run(1);
  assert.equal(fault.revision, faultRevision);
  assert.equal(evidence(t, "fault", fault, "QUALITY_SCENARIO_FAILED").assertions, 2);
  const fix = fault.fixes.find(fix => fix.code === "QUALITY_SCENARIO_FAILED");
  assert.equal(fix.file, path);
  assert.match(fix.action, /overlapping history pages/);

  game.save("dist/rounds.mjs", STATS);
  const repairRevision = game.commit("Restore deduplication in game logic");
  const repaired = game.run(0);
  assert.equal(repaired.revision, repairRevision);
  assert.notEqual(repairRevision, healthyRevision);
  assert.equal(evidence(t, "repair", repaired, "QUALITY_SCENARIO_PASSED").assertions, 3);
});
