import assert from "node:assert/strict";
import test from "node:test";
import { dataRecoveryCoverage, dataRecoveryGuidance } from "../bin/quality-data-recovery.mjs";

const TIMER = `import { PlatformClient as SDKClient } from "@randseed/server-sdk";
export const dataClient = new SDKClient();
export async function waitFor<T>(promise: Promise<T>, ms: number): Promise<T | symbol> {
  return await Promise.race<T | symbol>([
    promise,
    new Promise(resolve => { setTimeout(() => resolve(EXPIRED), ms); }),
  ]);
}
`;
const WALLET = `import { waitFor as wait, dataClient as client } from "./timer";
export async function readWallet(playerId: string) {
  const task = (async () => {
    const result = await wait(
      client.data.get<Wallet>(COLLECTION, playerId),
      remaining
    );
    if (result !== EXPIRED) { return result; }
    return { status: "read_failed" };
  })();
  return await task;
}
`;
const TICK = `import { readWallet as load } from "./wallet";
export async function hydrate() {
  const now = Date.now();
  for (const id of candidates) {
    const loaded = await load(id);
    if (loaded.status === "read_failed") {
      state.walletSyncState[id] = "unverified";
    }
  }
}
`;

function snapshot(file, source) {
  const code = source.replace(/\/\/[^\r\n]*|(["'])([^"'\r\n]*)\1/g, text => " ".repeat(text.length));
  return { file, source, code };
}

function scan({ timer = TIMER, wallet = WALLET, tick = TICK, walletFile = "src/backend/wallet.ts" } = {}) {
  const files = [
    snapshot("src/backend/timer.ts", timer),
    snapshot(walletFile, wallet),
    snapshot("src/backend/tick.ts", tick),
  ];
  return dataRecoveryCoverage(files, { serverSource: file => file.startsWith("src/backend/") });
}

test("reports a linked timed wallet read with a positive server retry and unresolved data gate", () => {
  const [finding, extra] = scan();
  assert.equal(extra, undefined);
  assert.equal(finding.code, "SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED");
  assert.equal(finding.advisory, false);
  assert.equal(finding.snapshot.file, "src/backend/wallet.ts");
  assert.equal(finding.index, WALLET.indexOf("client.data.get"));
  assert.match(finding.action, /scoped read through late completion/);
  const [, guide] = dataRecoveryGuidance.find(([code]) => code === finding.code);
  assert.deepEqual(guide.scenarios, ["cold-start", "slow-io"]);
  assert.match(guide.acceptanceCriteria.join(" "), /2300 ms.*no manual retry/);
});

test("keeps a verified timeout pattern advisory without a positively linked state gate", () => {
  const [finding] = scan({ tick: "" });
  assert.equal(finding.code, "SOURCE_ROOM_DATA_RECOVERY_REVIEW");
  assert.equal(finding.advisory, true);
  const [commentOnly] = scan({ tick: TICK.replace('state.walletSyncState[id] = "unverified";',
    '// state.walletSyncState[id] = "unverified";') });
  assert.equal(commentOnly.advisory, true);
});

test("recognizes a Room callback setting boolean readiness and alternate result statuses", () => {
  const callback = TICK.replace("hydrate()", "tick()").replace("  const now = Date.now();\n", "");
  const boolean = callback.replace('loaded.status === "read_failed"', "!loaded.ok")
    .replace('state.walletSyncState[id] = "unverified"', "state.accountReady[id] = false");
  const alternate = callback.replace('"read_failed"', '"unavailable"').replace('"unverified"', '"pending"');
  for (const tick of [boolean, alternate]) {
    const [finding] = scan({ tick });
    assert.equal(finding.code, "SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED");
  }
});

test("reviews a direct inline timeout race as advisory", () => {
  const wallet = WALLET.replace(
    "await wait(\n      client.data.get<Wallet>(COLLECTION, playerId),\n      remaining\n    )",
    "await Promise.race([client.data.get<Wallet>(COLLECTION, playerId),\n" +
      "      new Promise(resolve => setTimeout(() => resolve(EXPIRED), remaining))])",
  );
  const [finding] = scan({ wallet });
  assert.equal(finding.code, "SOURCE_ROOM_DATA_RECOVERY_REVIEW");
  assert.equal(finding.advisory, true);
});

for (const [name, inputs] of [
  ["a coalesced read it cannot link to an eager GET", {
    wallet: WALLET.replace("client.data.get<Wallet>(COLLECTION, playerId)", "readForScope(playerId)"),
  }],
  ["a cancellable read implementation", {
    timer: TIMER.replace("return await Promise.race", "controller.abort(); return await Promise.race"),
  }],
  ["an eager read that adopts late data in its own continuation", {
    wallet: WALLET.replace("client.data.get<Wallet>(COLLECTION, playerId),",
      "client.data.get<Wallet>(COLLECTION, playerId).then(acceptIfFresh),"),
  }],
  ["the exact timeout helper owning the read result independently of the wait", {
    timer: TIMER.replace("return await Promise.race", "promise.then(acceptIfFresh); return await Promise.race"),
  }],
  ["a similarly named client from a different dependency", {
    timer: TIMER.replace("@randseed/server-sdk", "unrelated-sdk"),
  }],
  ["unresolved timer bindings", { wallet: WALLET.replace('"./timer"', '"./some-library"') }],
  ["a shadowed client", { wallet: WALLET.replace("playerId: string", "client: Cache, playerId: string") }],
  ["a shadowed local timeout helper", {
    wallet: WALLET.replace("const task =", "const wait = customWait;\n  const task ="),
  }],
  ["browser source", { walletFile: "src/frontend/wallet.ts" }],
  ["an eager call appearing only in a comment", {
    wallet: WALLET.replace("client.data.get<Wallet>(COLLECTION, playerId)", "cachedValue // client.data.get<Wallet>(COLLECTION, playerId)"),
  }],
]) {
  test("does not infer a missing recovery plan from " + name, () => {
    assert.deepEqual(scan(inputs), []);
  });
}

test("an unrelated continuation does not clear the matched source evidence", () => {
  const file = TIMER + "\nfunction unrelated(promise) { promise.then(acceptIfFresh); }";
  const [finding] = scan({ timer: file });
  assert.equal(finding.code, "SOURCE_ROOM_DATA_RECOVERY_UNVERIFIED");
});
