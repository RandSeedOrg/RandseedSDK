import { reconnect } from "../../adapter.mjs";

export default function versionBuild({ assert }) {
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
}
