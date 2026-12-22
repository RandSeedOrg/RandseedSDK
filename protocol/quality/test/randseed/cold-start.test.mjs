import { createBalance, createSettlement } from "../../adapter.mjs";
import { revisionedRecord } from "../../kit.mjs";

async function checkSettlementRecovery(assert) {
  // Share a fake durable store across two game instances. Drive recovery
  // directly so a missed write cannot hide behind an extra Room tick.
  const intents = new Map();
  const results = new Map();
  const settledKeys = new Set();
  let points = 0;
  let available = false;
  let attempts = 0;
  const store = {
    enqueue: async result => intents.set(result.matchId, result),
    pending: async () => [...intents.values()],
    acknowledge: async matchId => intents.delete(matchId),
    async writeResultOnce(key, result) {
      attempts += 1;
      if (!available) throw new Error("Fixture write unavailable");
      // This fake models an atomic write by key. Bind the scenario to
      // the game's actual idempotency path and verify its stored outcomes.
      if (settledKeys.has(key)) return;
      settledKeys.add(key);
      results.set(result.matchId, result);
      points += result.points;
    },
  };
  const result = { matchId: "fixture-ended-match", points: 3 };
  const original = createSettlement(store);
  await original.finish(result);
  await original.retryPending();
  assert.equal(attempts, 1);
  assert.equal(results.size, 0);
  assert.equal(intents.size, 1, "The game retains the failed terminal settlement");

  available = true;
  const restarted = createSettlement(store);
  await restarted.retryPending();
  assert.deepEqual(results.get(result.matchId), result);
  assert.equal(intents.size, 0);
  await restarted.finish(result);
  await restarted.retryPending();
  assert.equal(results.size, 1);
  assert.equal(points, 3, "Replayed settlement cannot award points again");
}

export default async function coldStart({ assert, capabilities, skip }) {
  if (!capabilities.includes("persistence")) return skip();
  const store = revisionedRecord(100);
  let available = false;
  const game = createBalance({
    put: store.put,
    async read() {
      if (!available) throw new Error("Fixture read unavailable");
      return store.read();
    },
  });

  const hydrated = await game.hydrate().then(() => true, () => false);
  assert.equal(hydrated, false, "A failed load must remain distinguishable from an absent record");
  assert.equal(game.balance(), undefined);
  available = true;
  await game.hydrate();
  await game.hydrate();
  assert.equal(game.balance(), 100, "Restart restores the saved balance without minting units");

  await game.sync([]);
  assert.deepEqual(await store.read(), { units: 100, revision: 1 }, "An empty batch must not write");
  await store.put(1, 135);
  await game.sync([5]);
  assert.deepEqual(await store.read(), { units: 140, revision: 3 }, "A stale writer reconciles against the latest units");
  await checkSettlementRecovery(assert);
}
