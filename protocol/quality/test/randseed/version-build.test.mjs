import { openWithScopeRefresh, reconnect } from "../../adapter.mjs";

async function checkScopeRetry(assert, session) {
  const calls = [];
  const original = { ...session, scope: "old-scope" };
  let refreshes = 0;
  const refresh = async () => {
    refreshes += 1;
    return "new-scope";
  };
  const changed = Object.assign(new Error("Fixture scope changed"), { code: "ROOM_SCOPE_CHANGED" });
  const open = async binding => {
    calls.push(binding);
    if (binding.scope === original.scope) throw changed;
    return binding;
  };
  const updated = { ...session, scope: "new-scope" };
  assert.deepEqual(await openWithScopeRefresh(original, open, refresh), updated);
  assert.deepEqual(calls, [original, updated], "Retry with fresh scope and preserve the full allocation");

  let failures = 0;
  const result = await openWithScopeRefresh(original, async () => {
    failures += 1;
    if (failures <= 2) throw changed;
  }, refresh).catch(error => error);
  assert.equal(result, changed, "Expose a scope failure after the bounded retry");
  assert.equal(failures, 2);
  assert.equal(refreshes, 2);
}

export default async function versionBuild({ assert }) {
  // A synthetic allocation with an opaque routing prefix. The publisher's
  // version label stays the same across the two runtime builds.
  const room = {
    room: "room-a",
    runtime: "runtime-42",
    publisherVersion: "2.0.0",
    socketUrl: "wss://example.invalid/game/local-game/v/42/rooms/room-a/stream",
  };
  const nextBuild = { runtime: "runtime-43", publisherVersion: "2.0.0" };
  assert.equal(reconnect(room, "room-b", room.runtime), null);
  assert.equal(reconnect(room, "room-a", nextBuild.runtime), null, "A new runtime cannot resume the old room's state");
  assert.equal(reconnect(room, "room-a", room.runtime), room.socketUrl, "Keep the full allocated path on old-room reconnect");
  await checkScopeRetry(assert, room);
}
