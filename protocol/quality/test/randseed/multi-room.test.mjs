import { createConnectionGate, createRoomSession } from "../../adapter.mjs";

function checkConnectionOrder(assert) {
  // Use events from the actual game's verified connection boundary. Repeat
  // these sequences for a room switch and a reconnect to the same room.
  const gate = createConnectionGate();
  const active = { phase: "active" };
  const ended = { phase: "ended", winner: "seat-a" };
  const first = gate.begin();
  gate.connected(first);
  assert.equal(gate.canAct(), false, "Connected alone does not open input");
  gate.acceptSnapshot(first, active);
  assert.equal(gate.canAct(), true);

  const second = gate.begin();
  gate.connected(first);
  gate.acceptSnapshot(first, ended);
  gate.closed(first);
  assert.equal(gate.visible(), undefined, "Ignore a previous connection's snapshot");
  gate.acceptSnapshot(second, active);
  assert.equal(gate.canAct(), false, "A snapshot alone does not open input");
  gate.connected(second);
  assert.equal(gate.canAct(), true, "Snapshot-first arrival can open input without a second frame");
  gate.closed(second);
  gate.acceptSnapshot(second, ended);
  assert.deepEqual(gate.visible(), ended, "A final snapshot still renders after close");
  gate.connected(second);
  gate.acceptSnapshot(second, active);
  assert.deepEqual(gate.visible(), ended);
  assert.equal(gate.canAct(), false, "A late event cannot reopen a terminated connection");
}

export default function multiRoom({ assert }) {
  const session = createRoomSession();
  const first = session.enter();
  assert.equal(session.act(), false, "Gate input until this room is ready");
  session.refresh(first, 25);
  session.refresh(first, 30);
  assert.equal(session.balance(), 30, "An unlocked session accepts the new cloud balance");

  session.lock();
  assert.equal(session.act(), true);
  session.refresh(first, 40);
  assert.equal(session.balance(), 29, "Reconnecting during play preserves the locked units");

  const second = session.enter();
  session.refresh(first, 40);
  assert.equal(session.act(), false, "The previous room cannot unlock input in the new room");
  assert.equal(session.balance(), undefined);
  session.refresh(second, 15);
  assert.equal(session.act(), true);
  assert.equal(session.balance(), 14);
  checkConnectionOrder(assert);
}
