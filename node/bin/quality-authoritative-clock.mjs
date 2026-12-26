import { isDeepStrictEqual } from "node:util";
import { projection } from "./quality-guard-v2.mjs";

const identifiers = await import("../dist/protocol-identifiers.js").catch(() => null);
const DAY_MS = 24 * 60 * 60 * 1000;
const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;
const MAX_DATE_MS = 8_640_000_000_000_000;

function need(condition) {
  if (!condition) throw new Error("Invalid authoritative clock evidence");
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function epoch(value) {
  return positiveInteger(value) && value <= MAX_DATE_MS;
}

function readPolicy(raw) {
  const policy = projection(raw);
  if (!policy) return;
  const { action, firstAtMs, countdown, mode, fallback, hostVerified, replayable, cooldownMs } = policy;
  let { boundaryMs, nextBoundaryMs } = policy;
  const modeKeys = mode === "calendar" ? ["boundaryMs", "nextBoundaryMs"]
    : mode === "cooldown" ? ["cooldownMs"] : ["boundaryMs", "nextBoundaryMs", "cooldownMs"];
  const keys = ["action", "firstAtMs", "countdown", "mode", "fallback", "hostVerified", "replayable",
    ...modeKeys];
  need(Object.keys(policy).every(key => keys.includes(key)));
  need(action === undefined || identifiers.isValidActionCode(action));
  need(firstAtMs === undefined || (epoch(firstAtMs) && firstAtMs + DAY_MS <= MAX_DATE_MS));
  need(countdown === undefined || typeof countdown === "boolean");
  need(mode === undefined || mode === "calendar" || mode === "cooldown");
  need(fallback === undefined || fallback === "input" || fallback === "host");
  need(hostVerified === undefined || hostVerified === true);
  need(replayable === undefined || replayable === true);
  need(cooldownMs === undefined || positiveInteger(cooldownMs));
  if (mode === "cooldown" && firstAtMs !== undefined && cooldownMs !== undefined) {
    boundaryMs = firstAtMs + cooldownMs;
    nextBoundaryMs = boundaryMs + cooldownMs;
  }
  validateBoundaries(firstAtMs, boundaryMs, nextBoundaryMs);
  if ([action, firstAtMs, countdown, mode, boundaryMs, nextBoundaryMs].includes(undefined)
    || (fallback && (hostVerified === undefined || replayable === undefined))) return;
  return { action, firstAtMs, boundaryMs, nextBoundaryMs, countdown, fallback };
}

function validateBoundaries(firstAtMs, boundaryMs, nextBoundaryMs) {
  need(boundaryMs === undefined || (epoch(boundaryMs) && (firstAtMs === undefined || firstAtMs < boundaryMs)));
  need(nextBoundaryMs === undefined || (epoch(nextBoundaryMs) && (boundaryMs === undefined || boundaryMs < nextBoundaryMs)));
}

function mixedTimes(serverTimeMs, conflictMs, fallback) {
  return { serverTimeMs, inputTimestamp: conflictMs, ...(fallback === "host" && { hostTimeMs: conflictMs }) };
}

function buildSteps({ firstAtMs, boundaryMs, nextBoundaryMs, fallback }) {
  const firstTimes = fallback === "input" ? { inputTimestamp: firstAtMs }
    : fallback === "host" ? { hostTimeMs: firstAtMs } : mixedTimes(firstAtMs, boundaryMs);
  const first = { kind: "first", times: firstTimes, nextAtMs: boundaryMs };
  return [
    { kind: "missing", times: {}, nextAtMs: null },
    ...(fallback === "input" ? [] : [{ kind: "untrusted", times: { inputTimestamp: firstAtMs }, nextAtMs: null }]),
    first,
    ...(fallback ? [{ ...first, kind: "replay" }] : []),
    ...["repeat", "client-shift", "restored"].map(kind => ({
      kind, times: { serverTimeMs: firstAtMs }, nextAtMs: boundaryMs,
    })),
    { kind: "before", times: mixedTimes(boundaryMs - 1, boundaryMs, fallback), nextAtMs: boundaryMs },
    { kind: "boundary", times: mixedTimes(boundaryMs, boundaryMs - 1, fallback), nextAtMs: nextBoundaryMs },
  ];
}

function clientFields(firstAtMs, shifted) {
  const dayAnchor = shifted ? firstAtMs + DAY_MS : firstAtMs;
  return {
    clientTimeMs: shifted ? dayAnchor - TOKYO_OFFSET_MS : dayAnchor,
    clientDay: new Date(dayAnchor).toISOString().split("T")[0],
    clientTimeZone: shifted ? "Asia/Tokyo" : "UTC",
  };
}

function requestFor({ kind, times }, { action, firstAtMs }) {
  return Object.freeze({
    kind, action, actionId: `clock-${kind === "replay" ? "first" : kind}`, ...times,
    ...clientFields(firstAtMs, kind === "client-shift"),
  });
}

function validateObservation(value, step, { nextAtMs }, { fallback, countdown }) {
  const observed = projection(value) ?? {};
  const { action, receipt, usedTimeMs, nextEligibleAtMs, restored, replayed, countdownMs } = observed;
  const status = ["first", "replay", "boundary"].includes(step.kind) ? "applied" : "rejected";
  const used = step.serverTimeMs ?? (fallback === "input" ? step.inputTimestamp
    : fallback === "host" ? step.hostTimeMs : undefined) ?? null;
  const required = [
    [action, step.action], [receipt?.actionId, step.actionId], [receipt?.status, status],
    [usedTimeMs, used], [nextEligibleAtMs, nextAtMs],
  ];
  projection(receipt);
  if (countdown && used !== null) required.push([countdownMs, nextAtMs - used]);
  if (step.kind === "restored") required.push([restored, true]);
  if (step.kind === "replay") required.push([replayed, true]);
  for (const [actual, expected] of required) need(actual === undefined || actual === expected);
  const before = projection(observed.before), after = projection(observed.after);
  if (before && after) need(isDeepStrictEqual(before, after) === (status === "rejected"));
  return { before, after, complete: Boolean(before && after && required.every(([actual]) => actual !== undefined)) };
}

function compareProjection(observed, expected) {
  if (observed && expected) need(isDeepStrictEqual(observed, expected));
}

async function verify(policy, driver) {
  let complete = true;
  let first, previous;
  for (const plan of buildSteps(policy)) {
    const step = requestFor(plan, policy);
    const result = validateObservation(await driver(step), step, plan, policy);
    if (step.kind === "replay") {
      compareProjection(result.before, first?.before);
      compareProjection(result.after, first?.after);
    } else {
      compareProjection(result.before, previous);
      previous = result.after;
    }
    if (step.kind === "first") first = result;
    complete &&= result.complete;
  }
  return complete;
}

export function createAuthoritativeClockEvidence() {
  let status = "missing", started = false;
  const api = Object.freeze({
    async checkAction(raw, driver) {
      if (started) {
        status = "mismatch";
        return false;
      }
      started = true;
      if (!identifiers) return false;
      try {
        const policy = readPolicy(raw);
        need(driver === undefined || typeof driver === "function");
        if (!policy || !driver || !await verify(policy, driver) || status === "mismatch") return false;
        status = policy.fallback ? "verified" : "room";
        return true;
      } catch {
        status = "mismatch";
        return false;
      }
    },
  });
  return { api, result: () => status };
}
