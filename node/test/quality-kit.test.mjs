import assert from "node:assert/strict";
import test from "node:test";
import { createBalance, createRoster, readStatistics } from "../../protocol/quality/adapter.mjs";
import { deferred, fakePages, revisionedRecord } from "../../protocol/quality/kit.mjs";

test("revisioned fixture rejects stale writes and reconciliation preserves concurrent credit", async () => {
  const store = revisionedRecord(20);
  const initial = await store.read();
  await store.put(initial.revision, 28);
  await assert.rejects(store.put(initial.revision, 21), { httpStatus: 409, code: "DATA_REVISION_CONFLICT" });
  assert.deepEqual(await store.read(), { units: 28, revision: 2 });

  const balance = createBalance(store);
  await balance.hydrate();
  await store.put(2, 31);
  await balance.sync([2]);
  assert.equal(balance.balance(), 33);
  assert.deepEqual(await store.read(), { units: 33, revision: 4 });
});

test("a delayed fixture read cannot revive the projection of a departed member", async () => {
  const gate = deferred();
  const fresh = deferred();
  const reads = [gate, fresh];
  const room = createRoster(() => reads.shift().promise);
  const { loaded } = room.join("seat-a");
  room.leave("seat-a");
  const rejoin = room.join("seat-a");
  gate.resolve(["obsolete"]);
  await loaded;
  assert.equal(room.view("seat-a"), undefined);
  fresh.resolve(["history"]);
  await rejoin.loaded;
  assert.deepEqual(room.active(), ["seat-a"]);
  assert.deepEqual(room.view("seat-a"), ["history"]);
});

test("page fixture supplies an opaque token and exposes incomplete aggregation", async () => {
  const pages = fakePages([{ id: "a" }], [{ id: "a" }, { id: "b" }]);
  await assert.rejects(readStatistics(pages.list, 1), /page limit/);
  assert.deepEqual(await readStatistics(pages.list, 2), [{ id: "a" }, { id: "b" }]);
  assert.deepEqual(pages.requests, [undefined, undefined, "fixture-next-page"]);
});
