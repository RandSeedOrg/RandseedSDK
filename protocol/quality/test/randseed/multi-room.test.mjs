import { createRoomSession } from "../../adapter.mjs";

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
}
