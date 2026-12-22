// Synthetic game model for the sample. Bind each scenario to your game's
// own implementation and inject test doubles for its external calls.
export function createBalance(store) {
  let balance;
  let busy = false;

  async function sync(intents) {
    if (busy) throw new Error("Balance update already in progress");
    busy = true;
    try {
      if (!intents.length) return;
      if (!balance) throw new Error("Load the balance first");
      const delta = intents.reduce((sum, units) => sum + units, 0);
      try {
        balance = await store.put(balance.revision, balance.units + delta);
      } catch (error) {
        if (error.code !== "DATA_REVISION_CONFLICT") throw error;
        const latest = await store.read();
        balance = await store.put(latest.revision, latest.units + delta);
      }
    } finally {
      busy = false;
    }
  }

  return {
    async hydrate() {
      balance = await store.read();
    },
    sync,
    balance: () => balance?.units,
  };
}

export function createRoomSession() {
  let epoch = 0;
  let ready = false;
  let locked = false;
  let units;

  return {
    enter() {
      ready = false;
      locked = false;
      units = undefined;
      return ++epoch;
    },
    refresh(token, cloudUnits) {
      if (token !== epoch || locked) return;
      units = cloudUnits;
      ready = true;
    },
    lock() {
      locked = true;
    },
    act() {
      if (!ready) return false;
      units -= 1;
      return true;
    },
    balance: () => units,
  };
}

export function createRoster(readHistory) {
  const players = new Map();
  let tick = 0;
  async function attachHistory(player, membership) {
    const history = await readHistory(player);
    if (players.get(player) === membership) membership.history = history;
  }
  return {
    join(player) {
      const membership = {};
      players.set(player, membership);
      return { loaded: attachHistory(player, membership) };
    },
    leave: player => players.delete(player),
    tick: () => ++tick,
    view: player => players.get(player)?.history,
    active: () => [...players.keys()],
  };
}

export function createGuardedPhase(deadlineMs) {
  let phase = "open";
  let accepted = 0;
  return {
    apply(input, ctx) {
      if (!Number.isSafeInteger(ctx.serverTimeMs)) return false;
      if (ctx.serverTimeMs >= deadlineMs) phase = "expired";
      if (phase !== "open" || input.phase !== phase) return false;
      accepted += 1;
      return true;
    },
    state: () => ({ phase, accepted }),
  };
}

export async function recoverAction(result, receipt, offerNewAttempt) {
  if (result.status === 409 && result.code === "ROOM_CONFLICT" && result.inputConflict === "stale_tick") {
    return offerNewAttempt();
  }
  return receipt();
}

export function createInventory(wallet, initialUnits) {
  let units = initialUnits;
  let reserved = 0;
  const events = new Set();
  return {
    purchase: request => wallet.purchase(request),
    grant(event) {
      if (event.type !== "item_granted" || events.has(event.eventId)) return;
      events.add(event.eventId);
      units += event.units;
    },
    reserve(amount) {
      units -= amount;
      reserved += amount;
    },
    balances: () => ({ units, reserved }),
  };
}

export async function readStatistics(list, maxPages) {
  const records = new Map();
  let cursor;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await list(cursor);
    for (const record of result.records) records.set(record.id, record);
    if (!result.next) return [...records.values()];
    cursor = result.next;
  }
  throw new Error("Fixture statistics exceeded the page limit");
}

// Treat the fixture URL as opaque. In a game, keep the whole URL supplied
// by the host and use the allocated room binding for reconnect.
export function reconnect(session, currentRoom, currentRuntime) {
  if (session.room !== currentRoom || session.runtime !== currentRuntime) return null;
  return session.socketUrl;
}
