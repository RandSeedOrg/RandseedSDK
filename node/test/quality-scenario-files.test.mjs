import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { readScenarioSnapshots } from "../bin/quality-scenario-files.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "randseed-scenario-files-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function write(file, source) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  function inspect(scenarios) {
    return readScenarioSnapshots(root, { scenarios }, (file, source) => ({
      file, source, lineCount: source.split("\n").length,
      code: source.replace(/\/\*[\s\S]*?\*\/|'[^'\n]*'|"[^"\n]*"|`[^`]*`/g, value => value.replace(/[^\n]/g, " ")),
    }));
  }
  return { root, write, inspect };
}

test("selects reachable modules and preserves shared scenario provenance", t => {
  const { write, inspect } = fixture(t);
  write("test/randseed/cold-start.test.mjs", `
import {
  createDriver as bind,
} from "./common.mjs";
import "./side-effect.mjs";
import def, { observe } from "./extra.mjs";
`);
  write("test/randseed/multi-room.test.mjs", 'import * as driver from "./common.mjs";');
  write("test/randseed/clock.test.mjs", 'import "./unrelated.mjs";');
  write("test/randseed/common.mjs", 'export { bind } from "./driver.mjs";');
  write("test/randseed/driver.mjs", 'export * from "./common.mjs";');
  write("test/randseed/side-effect.mjs", "export {};");
  write("test/randseed/extra.mjs", "export {};");
  write("test/randseed/unrelated.mjs", "export {};");
  const observed = inspect(["clock", "multi-room", "cold-start"]);
  const provenance = new Map(observed.map(({ file, scenarios }) => [file.split("/").at(-1), [...scenarios]]));
  assert.deepEqual(provenance, new Map([
    ["cold-start.test.mjs", ["cold-start"]],
    ["common.mjs", ["cold-start", "multi-room"]],
    ["side-effect.mjs", ["cold-start"]],
    ["extra.mjs", ["cold-start"]],
    ["driver.mjs", ["cold-start", "multi-room"]],
    ["multi-room.test.mjs", ["multi-room"]],
  ]));
});

test("ignores imports in comments, traversal, symlinks and dynamic imports", t => {
  const { root, write, inspect } = fixture(t);
  write("test/randseed/slow-io.test.mjs", `
/*
import "./lookalike.mjs";
*/
import "./../external.mjs";
import "./linked.mjs";
import "./linked-directory/hidden.mjs";
await import("./lookalike.mjs");
`);
  write("test/randseed/lookalike.mjs", "export {};");
  write("test/external.mjs", "export {};");
  write("test/other/hidden.mjs", "export {};");
  symlinkSync("../external.mjs", join(root, "test/randseed/linked.mjs"));
  symlinkSync("../other", join(root, "test/randseed/linked-directory"));
  assert.deepEqual(inspect(["slow-io"]).map(item => item.file), ["test/randseed/slow-io.test.mjs"]);
});

test("bounds the graph depth and rejects oversized modules", t => {
  const { write, inspect } = fixture(t);
  write("test/randseed/cold-start.test.mjs", 'import "./depth-1.mjs";\nimport "./oversized.mjs";');
  for (let depth = 1; depth <= 5; depth += 1) {
    write(`test/randseed/depth-${depth}.mjs`, `import "./depth-${depth + 1}.mjs";`);
  }
  write("test/randseed/oversized.mjs", "a".repeat(140 * 1024));
  const files = inspect(["cold-start"]).map(item => item.file);
  assert.equal(files.length, 5);
  assert.equal(files.at(-1), "test/randseed/depth-4.mjs");
});
