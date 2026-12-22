import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { inspectSource } from "../bin/quality-source.mjs";

const code = "SOURCE_ROOM_READ_BUDGET_REVIEW";
const first = `
export async function loadAccount(budgetMs: number) {
  const deadline = Date.now() + budgetMs;
  await waitForPendingWrites();
`;
const read = `
  const remaining = deadline - Date.now();
  return await withTimeout(platformDataClient.data.get<Row>("synthetic"), remaining);
`;

function scan(t, source, file = "src/backend/read.ts", backend = true) {
  const root = mkdtempSync(join(tmpdir(), "randseed-wallet-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, source);
  const report = { checks: [], fixes: [] };
  inspectSource(root, { backend: backend ? {} : null }, report);
  assert.deepEqual(report.checks, []);
  return report.fixes.filter(fix => fix.code === code);
}

test("warns at the Room server's authoritative read sharing a budget with a pending flush", t => {
  const source = first + read + "}";
  const [fix] = scan(t, source);
  assert.equal(fix.kind, "warning");
  assert.equal(fix.file, "src/backend/read.ts");
  assert.equal(fix.line, source.split("\n").findIndex(line => line.includes(".data.get")) + 1);
  assert.match(fix.action, /stale result.*write acknowledgment.*authoritative state.*original request identities/);
});

test("recognizes an immediately invoked async read using the same deadline", t => {
  const source = first + "\nconst task = (async () => {" + read + "})();\nreturn await task;\n}";
  assert.equal(scan(t, source).length, 1);
  assert.equal(scan(t, first + "\nconst task = async () => {" + read + "};\nreturn task;\n}").length, 0);
  assert.equal(scan(t, first + "return await withBudget(client.data.get(key), deadline - Date.now());\n}").length, 1);
});

test("ignores independent read timeouts, different functions, and unexecuted source", t => {
  assert.deepEqual(scan(t, first + 'return await withTimeout(platformClient.data.get(key), 500);\n}'), []);
  assert.deepEqual(scan(t, first + read.replace("deadline -", "independentDeadline -") + "}"), []);
  assert.deepEqual(scan(t, first + "}\nasync function readData() {" + read + "}"), []);
  assert.deepEqual(scan(t, first + "\n/* " + read + " */}"), []);
  assert.deepEqual(scan(t, first.replace("await waitForPendingWrites();", 'console.log("await waitForPendingWrites()");') + read + "}"), []);
});

test("ignores UI and static projects", t => {
  const source = first + read + "}";
  assert.deepEqual(scan(t, source, "src/frontend/read.ts"), []);
  assert.deepEqual(scan(t, source, "src/backend/read.ts", false), []);
});
