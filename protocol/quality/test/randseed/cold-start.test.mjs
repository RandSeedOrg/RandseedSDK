import { createBalance } from "../../adapter.mjs";
import { revisionedRecord } from "../../kit.mjs";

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
}
