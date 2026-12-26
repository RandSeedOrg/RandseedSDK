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

export function projection(value) {
  if (value === undefined) return;
  requireEvidence(plainRecord(value));
  const copy = copyJson(value);
  return Object.keys(copy).length ? copy : undefined;
}

function matchesGuard(action, data, expected) {
  return gameplay.matchesGameplayAction({ gameplayMode: "state-based", actions: [action] }, action, data, expected);
}

function normalizePolicy(policy) {
  const { validForMs, idempotent } = fields(policy, ["validForMs", "idempotent"]);
  if (policy !== undefined) {
    requireEvidence(Reflect.ownKeys(policy).every(key => key === "validForMs" || key === "idempotent"));
    requireEvidence(!Object.hasOwn(policy, "validForMs") || validForMs === null
      || (Number.isSafeInteger(validForMs) && validForMs > 0));
    requireEvidence(!Object.hasOwn(policy, "idempotent") || typeof idempotent === "boolean");
  }
  return { validForMs, idempotent: idempotent ?? false };
}

function requiredDelays({ validForMs }) {
  return typeof validForMs === "number" && validForMs <= DELAYS[0] ? [0, ...DELAYS] : DELAYS;
}

function caseDetails(kind, raw, action, guard, policy) {
  if (kind === "delayed") {
    const { delayMs } = fields(raw, ["delayMs"]);
    if (delayMs === undefined) return;
    requireEvidence(requiredDelays(policy).includes(delayMs));
    return { delayMs };
  }
  if (kind === "expired") {
    requireEvidence(policy.validForMs !== null);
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

function expectedStatus(kind, { validForMs }, details) {
  if (kind === "duplicate") return;
  if (kind !== "delayed") return "rejected";
  if (typeof validForMs !== "number") return "applied";
  if (details) return details.delayMs < validForMs ? "applied" : "rejected";
}

function validateOutcome(kind, policy, details, status, before, after) {
  const expected = expectedStatus(kind, policy, details);
  if (status !== undefined) {
    requireEvidence((status === "applied" || status === "rejected") && (!expected || status === expected));
  }
  if (!before || !after) return;
  const outcome = expected ?? status;
  if (kind === "duplicate" || outcome === "rejected") {
    requireEvidence(isDeepStrictEqual(before, after));
  } else if (outcome === "applied" && !policy.idempotent) {
    requireEvidence(!isDeepStrictEqual(before, after));
  }
}

function readObservation(kind, raw, policy) {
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
  const before = projection(supplied.before);
  const after = projection(supplied.after);
  const details = caseDetails(kind, raw, action, originalGuard, policy);
  validateOutcome(kind, policy, details, status, before, after);
  if ([action, originalGuard, actionGuard, actionId, receipt.actionId, status, before, after, details]
    .some(value => value === undefined)) return;
  return { action, actionId, data, originalGuard, status, before, after, ...details };
}

function verifyReplay(samples, delays) {
  const duplicate = samples.get("duplicate");
  if (!duplicate) return;
  const matched = delays.map(delay => samples.get(delay)).find(entry => entry?.actionId === duplicate.actionId);
  if (!matched) {
    requireEvidence(!delays.every(delay => samples.has(delay)));
    return;
  }
  requireEvidence(matched.status === "applied" && duplicate.originalGuard === matched.originalGuard
    && isDeepStrictEqual(duplicate.data, matched.data)
    && isDeepStrictEqual(duplicate.before, matched.after));
}

function collect(samples, kind, observation, policy) {
  const key = kind === "delayed" ? observation.delayMs : kind;
  for (const [otherKey, other] of samples) {
    requireEvidence(other.action === observation.action);
    if (key === otherKey) {
      requireEvidence(isDeepStrictEqual(other, observation));
    } else if (other.actionId === observation.actionId) {
      requireEvidence((kind === "duplicate" && typeof otherKey === "number")
        || (otherKey === "duplicate" && kind === "delayed"));
    }
  }
  samples.set(key, observation);
  verifyReplay(samples, requiredDelays(policy));
}

export function createGuardV2Evidence() {
  const samples = new Map();
  let policy;
  let mismatch = false;
  const api = Object.freeze({
    checkCase(kind, evidence) {
      if (!gameplay || !identifiers || mismatch) return false;
      try {
        requireEvidence(KINDS.includes(kind));
        const { policy: declared } = fields(evidence, ["policy"]);
        const observedPolicy = normalizePolicy(declared);
        const observation = readObservation(kind, evidence, observedPolicy);
        if (observation || declared !== undefined) {
          requireEvidence(!policy || isDeepStrictEqual(policy, observedPolicy));
          policy ??= observedPolicy;
        }
        if (!observation) return false;
        collect(samples, kind, observation, policy);
        return true;
      } catch {
        mismatch = true;
        return false;
      }
    },
  });
  function result() {
    if (mismatch) return { status: "mismatch" };
    if (!policy || !["stale", "duplicate", ...requiredDelays(policy)].every(key => samples.has(key))
      || (policy.validForMs !== null && !samples.has("expired"))) return { status: "missing" };
    return { status: "passed", action: samples.get("stale").action };
  }
  return { api, result };
}
