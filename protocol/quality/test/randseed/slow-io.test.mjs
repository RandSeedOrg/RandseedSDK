import { createRoster } from "../../adapter.mjs";
import { deferred } from "../../kit.mjs";

export default async function slowIo({ assert }) {
  const slow = deferred();
  const fast = deferred();
  const responses = [slow, fast];
  const room = createRoster(() => responses.shift().promise);

  // Keep the first I/O unresolved across two ticks and a rejoin.
  const first = room.join("seat-a");
  assert.deepEqual(room.active(), ["seat-a"], "A slow read must not block admission");
  assert.equal(room.tick(), 1);
  room.leave("seat-a");
  const current = room.join("seat-a");
  assert.equal(room.tick(), 2);

  fast.resolve(["new-history"]);
  await current.loaded;
  slow.resolve(["old-history"]);
  await first.loaded;
  assert.deepEqual(room.view("seat-a"), ["new-history"], "The departed member's projection stays invalid");
  room.leave("seat-a");
  assert.equal(room.view("seat-a"), undefined);
  assert.deepEqual(room.active(), []);
}
