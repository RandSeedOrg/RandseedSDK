const active = { type: "snapshot", id: "first-active", phase: "active" };
const ended = { type: "snapshot", id: "final", phase: "ended" };
const connected = { type: "status", status: "connected" };
const roster = { type: "players", players: [{ playerId: "seat-a" }, { playerId: "seat-b" }] };

async function checkAction(assert, driver, allowed, message) {
  const { actions } = driver.observe();
  assert.ok(Number.isSafeInteger(actions), "Count actual sends at the transport boundary");
  await driver.attemptAction();
  assert.equal(driver.observe().actions, actions + (allowed ? 1 : 0), message);
}

async function checkAdmission(assert, driver, entry, targetProtocol) {
  await driver.start();
  await driver.start();
  if (entry === "on-demand") {
    assert.equal(driver.observe().admissions, 0, "Mount and warm do not admit a player");
    await driver.play();
    await driver.play();
  }
  const { admissions, options, onlineCount } = driver.observe();
  assert.equal(admissions, 1, "Repeated startup cannot allocate a second seat");
  assert.equal(onlineCount, null, "Presence is unavailable until the first authoritative roster");
  assert.ok(options && typeof options === "object", "Capture the actual RoomClient options");
  if (targetProtocol === 2) {
    assert.ok(Object.hasOwn(options, "observationProtocol"), "Set observationProtocol on RoomClient itself");
    assert.equal(options.observationProtocol, 2, "The confirmed v2 target requires numeric protocol 2");
  } else {
    assert.equal(Object.hasOwn(options, "observationProtocol"), false, "Omit the option for the confirmed legacy target");
  }
}

async function checkFirstConnection(assert, driver) {
  await checkAction(assert, driver, false, "Do not send actions while joining");
  await driver.emit("current", connected);
  await checkAction(assert, driver, false, "Connected without a fresh snapshot must not allow input");
  await driver.emit("current", active);
  await driver.emit("current", roster);
  assert.equal(driver.observe().onlineCount, 2, "Use the real roster count");
  await checkAction(assert, driver, true, "The current connection and snapshot permit input");
  await driver.emit("current", { type: "players", players: [] });
  assert.equal(driver.observe().onlineCount, 0, "A confirmed empty roster is zero");
  await driver.emit("current", roster);
}

async function checkReconnect(assert, driver) {
  await driver.emit("current", { type: "status", status: "reconnecting" });
  assert.equal(driver.observe().onlineCount, null, "Reconnect makes the previous roster unavailable");
  await checkAction(assert, driver, false, "Reconnect locks input immediately");
  const fresh = { ...active, id: "reconnected-active" };
  await driver.emit("current", fresh);
  await checkAction(assert, driver, false, "A fresh snapshot without a connected status must not allow input");
  await driver.emit("current", connected);
  assert.equal(driver.observe().snapshotId, fresh.id, "The connected view uses this reconnect's fresh snapshot");
  await checkAction(assert, driver, true, "Snapshot-first recovery opens input when the connection returns");
}

async function checkTerminal(assert, driver) {
  await driver.emit("current", { type: "status", status: "closed" });
  await driver.emit("current", ended);
  await driver.emit("current", connected);
  await driver.emit("current", active);
  await driver.emit("current", roster);
  assert.equal(driver.observe().snapshotId, ended.id, "Render the final snapshot without reopening the room");
  assert.equal(driver.observe().onlineCount, null, "Ignore roster events after close");
  await checkAction(assert, driver, false, "Never send input after termination");
}

async function checkRoomSwitch(assert, driver, entry) {
  const { disconnects } = driver.observe();
  assert.ok(Number.isSafeInteger(disconnects), "Count cleanup at the transport boundary");
  await driver.leave();
  assert.equal(driver.observe().disconnects, disconnects + 1, "Dispose the active client on leave");
  assert.equal(driver.observe().snapshotId, null, "Leave clears the old view");
  assert.equal(driver.observe().onlineCount, null, "Leave makes the roster unavailable");
  await (entry === "automatic" ? driver.start() : driver.play());
  assert.equal(driver.observe().admissions, 2, "The next entry creates one new admission");
  await driver.emit("previous", connected);
  await driver.emit("previous", active);
  await driver.emit("previous", roster);
  assert.equal(driver.observe().snapshotId, null, "Ignore stale snapshots from the prior room");
  assert.equal(driver.observe().onlineCount, null, "Ignore stale presence from the prior room");
  await checkAction(assert, driver, false, "A previous connection cannot unlock the current room");
}

async function checkDenial(assert, driver, entry) {
  // The terminal connection may have already released its transport.
  await driver.leave();
  assert.equal(driver.observe().snapshotId, null, "Leave clears the final view");
  assert.equal(driver.observe().onlineCount, null, "Presence remains unavailable after leave");
  await (entry === "automatic" ? driver.start() : driver.play());
  assert.equal(driver.observe().admissions, 3, "Test access denial on a distinct admission attempt");
  await driver.emit("current", { type: "status", status: "error" });
  await driver.emit("current", connected);
  await driver.emit("current", active);
  await driver.emit("current", roster);
  assert.equal(driver.observe().snapshotId, null, "Do not render a denied connection as active");
  assert.equal(driver.observe().onlineCount, null, "A denied connection has no current roster");
  await checkAction(assert, driver, false, "Late events cannot reopen a denied connection");
}

/**
 * Optional helper for a game-bound multi-room test. Inject a driver that calls
 * the actual game and substitutes only the transport. Commands settle after
 * processing controlled events and must never wait for a live connection.
 * `observe()` reports admission, send and cleanup counts, effective client
 * options, and the game view's online count and displayed snapshot ID. Use
 * null when the roster is unavailable and zero for an authoritative empty roster.
 * Configure an explicitly verified target protocol or leave the scenario unverified.
 */
export async function verifyRoomConnectionLifecycle({ assert, skip }, { entry, targetProtocol, createDriver }) {
  if (targetProtocol !== 1 && targetProtocol !== 2) return skip();
  assert.ok(entry === "automatic" || entry === "on-demand", "Declare the intended room entry behavior");
  const driver = await createDriver();
  await checkAdmission(assert, driver, entry, targetProtocol);
  await checkFirstConnection(assert, driver);
  await checkReconnect(assert, driver);
  await checkRoomSwitch(assert, driver, entry);
  await driver.emit("current", connected);
  await driver.emit("current", active);
  await checkTerminal(assert, driver);
  await checkDenial(assert, driver, entry);
}
