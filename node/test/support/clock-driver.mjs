import config from "./clock-settings.mjs";

const FIRST = Date.UTC(2031, 5, 12, 14, 30);
const FIRST_RESET = Date.UTC(2031, 5, 12, 15);
const NEXT_RESET = Date.UTC(2031, 5, 13, 15);
const DAY_MS = 86_400_000;
const JAPAN_OFFSET_MS = 9 * 3_600_000;
const { fault, fallback, mode = "calendar" } = config;

export const policy = {
  action: "private_daily_claim", mode, firstAtMs: FIRST, countdown: true,
  ...(mode === "calendar" ? { boundaryMs: FIRST_RESET, nextBoundaryMs: NEXT_RESET } : { cooldownMs: DAY_MS }),
  ...(fallback && { fallback, hostVerified: true, replayable: true }),
};

function emptyWallet() {
  return { grants: 0, eligibleAt: null, receipts: {} };
}

function project(wallet) {
  return { private_grants: wallet.grants, private_eligibility: wallet.eligibleAt };
}

function serverTime(step) {
  if (step.kind === "before" && fault === "input-first") return step.inputTimestamp;
  if (step.kind === "missing" && fault === "client-clock") return step.clientTimeMs;
  const alternate = fallback === "input" ? step.inputTimestamp : fallback === "host" ? step.hostTimeMs : null;
  return step.serverTimeMs ?? alternate ?? null;
}

function nextEligibility(timestamp) {
  if (mode === "cooldown" && fault !== "calendar-cooldown") return timestamp + DAY_MS;
  const localDay = Math.floor((timestamp + JAPAN_OFFSET_MS) / DAY_MS);
  return (localDay + 1) * DAY_MS - JAPAN_OFFSET_MS;
}

function qualifies(wallet, timestamp, step) {
  if (timestamp === null) return false;
  if (step.kind === "client-shift" && fault === "client-day") {
    return Date.parse(`${step.clientDay}T00:00:00Z`) >= wallet.eligibleAt;
  }
  const adjusted = step.kind === "before" && fault === "early" ? timestamp + 1 : timestamp;
  return wallet.eligibleAt === null || adjusted >= wallet.eligibleAt;
}

function applyClaim(wallet, step) {
  const usedTimeMs = serverTime(step);
  const applied = qualifies(wallet, usedTimeMs, step);
  if (applied) {
    wallet.grants += step.kind === "boundary" && fault === "double-grant" ? 2 : 1;
    wallet.eligibleAt = nextEligibility(usedTimeMs);
  }
  const receipt = { actionId: step.actionId, status: applied ? "applied" : "rejected" };
  wallet.receipts[step.actionId] = receipt;
  const nextEligibleAtMs = wallet.eligibleAt;
  const countdownMs = usedTimeMs === null ? undefined : nextEligibleAtMs - usedTimeMs;
  return {
    action: step.action, receipt, usedTimeMs, nextEligibleAtMs,
    ...(countdownMs !== undefined && {
      countdownMs: step.kind === "repeat" && fault === "countdown" ? countdownMs + 1 : countdownMs,
    }),
  };
}

const grantsByStep = { missing: 0, untrusted: 0, first: 1, replay: 1, repeat: 1,
  "client-shift": 1, restored: 1, before: 1, boundary: 2 };

function expectedProjection(kind) {
  const private_grants = grantsByStep[kind];
  const boundaries = mode === "calendar" ? [FIRST_RESET, NEXT_RESET] : [FIRST + DAY_MS, FIRST + 2 * DAY_MS];
  return { private_grants, private_eligibility: boundaries[private_grants - 1] ?? null };
}

const copy = JSON.parse;
let wallet = emptyWallet();
let durable = JSON.stringify(wallet);
let firstState;

function observe(target, step) {
  const before = project(target);
  const result = applyClaim(target, step);
  return { ...result, before, after: project(target), expectedAfter: expectedProjection(step.kind) };
}

export function runClockStep(step) {
  if (step.kind === "first") firstState = durable;
  if (step.kind === "replay") return { ...observe(copy(firstState), step), replayed: true };
  if (step.kind === "restored") wallet = fault === "lost-wallet" ? emptyWallet() : copy(durable);
  const observed = observe(wallet, step);
  durable = JSON.stringify(wallet);
  if (step.kind === "before" && fault === "missing-observation") return;
  return { ...observed, ...(step.kind === "restored" && { restored: Object.hasOwn(wallet.receipts, "clock-first") }) };
}
