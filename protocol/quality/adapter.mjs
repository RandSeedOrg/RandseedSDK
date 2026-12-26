// Synthetic game model for the sample. Bind each scenario to your game's
// own implementation and inject test doubles for its external calls.
function markSampleUse() {
  const marker = Symbol.for("randseed.quality.sample-adapter");
  if (globalThis[marker] === false) globalThis[marker] = true;
}

export function createBalance(store) {
  markSampleUse();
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

// The game owns the durable intent store and an idempotent result writer.
export function createSettlement({ enqueue, pending, writeResultOnce, acknowledge }) {
  markSampleUse();
  return {
    finish: result => enqueue(result),
    async retryPending() {
      for (const result of await pending()) {
        try {
          await writeResultOnce(result.matchId, result);
          await acknowledge(result.matchId);
        } catch {
          // Keep the intent available for recovery after a transient failure.
        }
      }
    },
  };
}

export function createRoomSession() {
  markSampleUse();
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

// Hold the current connection's transport status and validated snapshot.
export function createConnectionGate() {
  markSampleUse();
  let current;
  return {
    begin() {
      const token = Symbol("fixture-connection");
      current = { token, transport: "connecting", frame: undefined };
      return token;
    },
    connected(token) {
      if (token !== current?.token || current.transport === "closed") return;
      current.transport = "connected";
    },
    closed(token) {
      if (token === current?.token) current.transport = "closed";
    },
    acceptSnapshot(token, frame) {
      if (token !== current?.token) return;
      if (current.frame?.phase === "ended") return;
      if (current.transport === "closed" && frame.phase !== "ended") return;
      current.frame = frame;
    },
    visible: () => current?.frame,
    canAct: () => current?.transport === "connected" && current.frame?.phase === "active",
  };
}

export function createRoster(readHistory) {
  markSampleUse();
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
  markSampleUse();
  let phase = "open";
  let accepted = 0;
  let turn = 1;
  const receipts = new Map();
  const guard = () => `turn:${turn}`;

  function apply(input, ctx) {
    if (!Number.isSafeInteger(ctx.serverTimeMs)) return false;
    if (ctx.serverTimeMs >= deadlineMs) phase = "expired";
    if (phase !== "open" || input?.action !== "confirm_move" || input.actionGuard !== guard()) return false;
    accepted += 1;
    return true;
  }

  return {
    apply,
    guard,
    advanceTurn: () => { turn += 1; },
    submit({ actionId, data }, ctx) {
      if (!receipts.has(actionId)) {
        const status = apply(data, ctx) ? "applied" : "rejected";
        receipts.set(actionId, { actionId, status });
      }
      return receipts.get(actionId);
    },
    state: () => ({ phase, accepted }),
  };
}

export function createClockProjection(initialMs) {
  markSampleUse();
  let remainingMs = initialMs;
  let previousElapsedMs = 0;
  let previousServerMs;
  let revision = 0;
  let cached;

  return {
    tick(elapsedMs, serverTimeMs) {
      const sampled = Number.isSafeInteger(serverTimeMs) && Number.isSafeInteger(previousServerMs);
      const delta = sampled ? serverTimeMs - previousServerMs : elapsedMs - previousElapsedMs;
      previousElapsedMs = elapsedMs;
      previousServerMs = serverTimeMs;
      const next = Math.max(0, remainingMs - Math.max(0, delta));
      if (next !== remainingMs) revision += 1;
      remainingMs = next;
    },
    remaining: () => remainingMs,
    view() {
      if (cached?.revision !== revision) cached = { revision, remainingMs };
      return cached;
    },
  };
}

export async function recoverAction(result, receipt, offerNewAttempt) {
  markSampleUse();
  if (result.status === 409 && result.code === "ROOM_CONFLICT" && result.inputConflict === "stale_tick") {
    return offerNewAttempt();
  }
  return receipt();
}

export function createInventory(wallet, initialUnits) {
  markSampleUse();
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

function mergeStatistics(earlier, incoming) {
  if (earlier?.source === "live" && incoming.source === "archive") {
    return { ...incoming, ...earlier };
  }
  return { ...earlier, ...incoming };
}

export async function readStatistics(list, maxPages) {
  markSampleUse();
  const records = new Map();
  let cursor;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await list(cursor);
    for (const record of result.records) records.set(record.id, mergeStatistics(records.get(record.id), record));
    if (!result.next) return [...records.values()];
    cursor = result.next;
  }
  throw new Error("Fixture statistics exceeded the page limit");
}

// Treat the fixture URL as opaque. In a game, keep the whole URL supplied
// by the host and use the allocated room binding for reconnect.
export function reconnect(session, currentRoom, currentRuntime) {
  markSampleUse();
  if (session.room !== currentRoom || session.runtime !== currentRuntime) return null;
  return session.socketUrl;
}

export async function openWithScopeRefresh(binding, open, refreshScope) {
  markSampleUse();
  try {
    return await open(binding);
  } catch (error) {
    if (error.code !== "ROOM_SCOPE_CHANGED") throw error;
    return open({ ...binding, scope: await refreshScope() });
  }
}
