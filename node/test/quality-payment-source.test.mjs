import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { inspectSource } from "../bin/quality-source.mjs";

const REQUIRED = "PAYMENT_EVIDENCE_REQUIRED";
const JS = `import { PlatformClient as SDKPlatform } from "@randseed/server-sdk";
const platform = new SDKPlatform();
export async function submit() { return await platform.purchase(input); }`;
const RUST = `use randseed_game_sdk::PlatformClient;
async fn submit(client: &PlatformClient) { client.purchase(request).await; }`;

function inspect(t, files, quality) {
  const root = mkdtempSync(join(tmpdir(), "quality-payment-source-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const [file, content] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  const report = { checks: [], fixes: [] };
  inspectSource(root, undefined, report, undefined, { quality });
  return { report, root };
}

test("the Node and Rust production purchase signals require payment evidence without a plan", t => {
  for (const [file, input, line] of [["server/payment.mjs", JS, 3], ["src/payment.rs", RUST, 2]]) {
    const { report } = inspect(t, { [file]: input });
    const check = report.checks.find(item => item.code === REQUIRED);
    const fix = report.fixes.find(item => item.code === REQUIRED);
    assert.deepEqual([check?.status, check?.file, check?.line], ["UNVERIFIED", file, line]);
    assert.deepEqual([fix?.kind, fix?.file, fix?.line], ["warning", file, line]);
  }
});

test("official client types and namespaces in linked source identify payment modules", t => {
  const quality = { capabilities: ["purchases"], scenarios: ["payments"] };
  const { report } = inspect(t, {
    "src/typed.ts": `import type { PlatformClient as PaymentClient } from "@randseed/server-sdk";
export function submit(client: PaymentClient) { return client.purchase(order); }`,
    "src/namespace.mjs": `import * as server from "@randseed/server-sdk";
const client = new server.PlatformClient();
client.purchase(order);`,
  }, quality);
  assert.deepEqual(quality.paymentModules, ["src/namespace.mjs", "src/typed.ts"]);
  assert.ok(!report.checks.some(item => item.code === REQUIRED));
});

test("a legacy selected plan and unrelated capability differ only on payment discovery", t => {
  for (const capability of ["purchases", "statistics"]) {
    const quality = { capabilities: [capability], scenarios: ["assets"] };
    const { report } = inspect(t, { "src/payments.mjs": JS }, quality);
    assert.equal(report.checks.some(item => item.code === REQUIRED), capability === "statistics");
    assert.deepEqual(quality.paymentModules, ["src/payments.mjs"]);
  }
});

test("unrelated or excluded code does not cause a payment requirement", t => {
  const quality = { capabilities: [], scenarios: [] };
  const { report, root } = inspect(t, {
    "src/no-sdk.mjs": JS.replace("@randseed/server-sdk", "@other/sdk"),
    "src/comments.mjs": `/* ${JS} */\nexport const example = "platform.purchase(input)";`,
    "src/not-linked.ts": `import { PlatformClient } from "@randseed/server-sdk";\nmyWallet.purchase(value);`,
    "examples/server.mjs": JS, "test/server.mjs": JS, "node_modules/foreign/source.mjs": JS,
    "fixtures/payment.rs": RUST, "src/mocks/payment.mjs": JS, "src/not-linked.rs": RUST.replace("randseed_game_sdk", "wallet"),
  }, quality);
  symlinkSync(join(root, "test/server.mjs"), join(root, "src/linked.mjs"));
  inspectSource(root, undefined, report, undefined, { quality });
  assert.deepEqual(quality.paymentModules, []);
  assert.ok(!report.checks.some(item => item.code === REQUIRED));
});

test("typed fields, inline clients, exact requests and Rust aliases retain purchase evidence", t => {
  const sources = {
    "src/typed.ts": `import type { PlatformClient } from "@randseed/server-sdk";
class Store { platform: PlatformClient; submit() { return this.platform.purchase(request); } }`,
    "src/inline.mjs": `import { PlatformClient as SDK } from "@randseed/server-sdk";
new SDK({client: mock}).purchase(request);`,
    "src/fingerprint.mjs": `export const submit = (platform) => platform.purchase({
  requestId, playerId, itemId, name, currency: "gcoin", amountAtomic: "1",
});`,
    "src/rust_alias.rs": `use randseed_game_sdk::PlatformClient as Platform;
fn submit(platform: &mut Platform) { platform.purchase(request); }`,
    "src/generic.mjs": `wallet.purchase({requestId, playerId, itemId, name, currency, amountAtomic});`,
    "src/partial.mjs": `platform.purchase({requestId, playerId, itemId, name, currency});`,
  };
  const quality = { capabilities: ["purchases"], scenarios: ["payments"] };
  inspect(t, sources, quality);
  assert.deepEqual(quality.paymentModules, ["src/fingerprint.mjs", "src/inline.mjs", "src/typed.ts", "src/rust_alias.rs"]);
});
