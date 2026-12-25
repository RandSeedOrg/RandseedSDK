import { isDeepStrictEqual } from "node:util";

const [gameplay, identifiers] = await Promise.all([
  import("../dist/gameplay-mode.js"), import("../dist/protocol-identifiers.js"),
]).catch(() => []);
const DELAYS = [100, 500, 1000, 1500];
const KINDS = ["delayed", "expired", "duplicate", "stale"];

function plainRecord(value) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requireEvidence(condition) {
  if (!condition) throw new Error("Invalid Guard v2 evidence");
}

function fields(record, names) {
  if (record === undefined) return {};
  requireEvidence(plainRecord(record));
  return Object.fromEntries(names.map(name => {
    const property = Object.getOwnPropertyDescriptor(record, name);
    requireEvidence(!property || Object.hasOwn(property, "value"));
    return [name, property?.value];
  }));
}

function copyJson(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value === 0 ? 0 : value;
  const array = Array.isArray(value);
  requireEvidence((array ? Object.getPrototypeOf(value) === Array.prototype : plainRecord(value)) && !ancestors.has(value));
  const keys = Reflect.ownKeys(value).filter(key => !array || key !== "length");
  if (array) requireEvidence(keys.length === value.length);
  ancestors.add(value);
  const entries = keys.map((key, index) => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    requireEvidence(typeof key === "string" && (!array || key === String(index))
      && field?.enumerable && Object.hasOwn(field, "value"));
    return [key, copyJson(field.value, ancestors)];
  });
  ancestors.delete(value);
  return array ? entries.map(([, entry]) => entry) : Object.fromEntries(entries);
}

function projection(value) {
  if (value === undefined) return;
  requireEvidence(plainRecord(value));
  const copy = copyJson(value);
  return Object.keys(copy).length ? copy : undefined;
}

function matchesGuard(action, data, expected) {
  return gameplay.matchesGameplayAction({ gameplayMode: "state-based", actions: [action] }, action, data, expected);
}

function caseDetails(kind, raw, action, guard) {
  if (kind === "delayed") {
    const { delayMs } = fields(raw, ["delayMs"]);
    if (delayMs === undefined) return;
    requireEvidence(DELAYS.includes(delayMs));
    return { delayMs };
  }
  if (kind === "expired") {
    const { deadlineMs, processedAtMs } = fields(raw, ["deadlineMs", "processedAtMs"]);
    if (deadlineMs === undefined || processedAtMs === undefined) return;
    requireEvidence(Number.isSafeInteger(deadlineMs) && deadlineMs >= 0 && deadlineMs === processedAtMs);
    return { deadlineMs };
  }
  if (kind === "stale") {
    const { currentGuard } = fields(raw, ["currentGuard"]);
    if (currentGuard === undefined || action === undefined || guard === undefined) return;
    requireEvidence(currentGuard !== guard && matchesGuard(action, { action, actionGuard: currentGuard }, currentGuard));
    return { currentGuard };
  }
  return {};
}

function readObservation(kind, raw) {
  const supplied = fields(raw, ["data", "originalGuard", "actionId", "receipt", "before", "after"]);
  const { originalGuard, actionId } = supplied;
  const data = projection(supplied.data);
  const { action, actionGuard } = fields(data, ["action", "actionGuard"]);
  const receipt = fields(supplied.receipt, ["actionId", "status"]);
  const { status } = receipt;
  if (action !== undefined && originalGuard !== undefined && actionGuard !== undefined) {
    requireEvidence(matchesGuard(action, data, originalGuard));
  }
  if (actionId !== undefined) requireEvidence(identifiers.isValidProtocolKey(actionId));
  if (receipt.actionId !== undefined) {
    requireEvidence(identifiers.isValidProtocolKey(receipt.actionId) && (actionId === undefined || actionId === receipt.actionId));
  }
  if (status !== undefined) {
    requireEvidence(kind === "duplicate" ? ["applied", "rejected"].includes(status)
      : status === (kind === "delayed" ? "applied" : "rejected"));
  }
  const before = projection(supplied.before);
  const after = projection(supplied.after);
  if (before && after) requireEvidence(isDeepStrictEqual(before, after) === (kind !== "delayed"));
  const details = caseDetails(kind, raw, action, originalGuard);
  if ([action, originalGuard, actionGuard, actionId, receipt.actionId, status, before, after, details]
    .some(value => value === undefined)) return;
  return { action, actionId, data, originalGuard, status, before, after, ...details };
}

function verifyReplay(samples) {
  const duplicate = samples.get("duplicate");
  if (!duplicate) return;
  const matched = DELAYS.map(delay => samples.get(delay)).find(entry => entry?.actionId === duplicate.actionId);
  if (!matched) {
    requireEvidence(!DELAYS.every(delay => samples.has(delay)));
    return;
  }
  requireEvidence(duplicate.originalGuard === matched.originalGuard && isDeepStrictEqual(duplicate.data, matched.data)
    && isDeepStrictEqual(duplicate.before, matched.after));
}

function collect(samples, kind, observation) {
  const key = kind === "delayed" ? observation.delayMs : kind;
  for (const [otherKey, other] of samples) {
    requireEvidence(other.action === observation.action);
    if (key === otherKey) {
      requireEvidence(isDeepStrictEqual(other, observation));
    } else if (other.actionId === observation.actionId) {
      requireEvidence((kind === "duplicate" && DELAYS.includes(otherKey))
        || (otherKey === "duplicate" && kind === "delayed"));
    }
  }
  samples.set(key, observation);
  verifyReplay(samples);
}

export function createGuardV2Evidence() {
  const samples = new Map();
  let mismatch = false;
  const api = Object.freeze({
    checkCase(kind, evidence) {
      if (!gameplay || !identifiers || mismatch) return false;
      try {
        requireEvidence(KINDS.includes(kind));
        const observation = readObservation(kind, evidence);
        if (!observation) return false;
        collect(samples, kind, observation);
        return true;
      } catch {
        mismatch = true;
        return false;
      }
    },
  });
  function result() {
    if (mismatch) return { status: "mismatch" };
    if (!["stale", "expired", "duplicate", ...DELAYS].every(key => samples.has(key))) return { status: "missing" };
    return { status: "passed", action: samples.get("expired").action };
  }
  return { api, result };
}
