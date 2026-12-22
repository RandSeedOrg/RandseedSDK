import { sdkConstructions } from "./quality-profile-source.mjs";

const FIELD = "observationProtocol";
const MAX_OPTIONS_LENGTH = 8_192;
const CLOSING = { "(": ")", "[": "]", "{": "}" };
const NUMBER = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|0x[\da-f]+|0b[01]+|0o[0-7]+)$/i;
const IDENTIFIER = "[A-Za-z_$][\\w$]*";
const SIMPLE_FIELD = new RegExp(`^(${IDENTIFIER})(?:\\s*:\\s*${IDENTIFIER}(?:\\.${IDENTIFIER})*)?$`);
const CONDITIONAL_SPREAD = /^\.\.\.\s*\(\s*[\w$.]+\s*\?\s*\{([^{}]*)\}\s*:\s*\{([^{}]*)\}\s*\)$/;
const DIRECT_SPREAD = /^\.\.\.\s*\{([^{}]*)\}$/;
const REASONS = {
  absent: "This official RoomClient has no observationProtocol option and defaults to the legacy protocol.",
  v2: "This official RoomClient explicitly selects Observation v2.",
  wrong: "This official RoomClient supplies a literal observationProtocol other than numeric 2.",
  uncertain: "This official RoomClient's effective observationProtocol could not be verified from its options.",
};
const CURRENT = { absent: "Omitted (legacy by default)", v2: "Numeric 2", wrong: "Unsupported literal", uncertain: "Could not verify" };
const ACTION = "If the target Play host requires Observation v2 or reports ROOM_SDK_UPGRADE_REQUIRED for this requirement, use a compatible browser SDK and set numeric observationProtocol: 2 directly in new RoomClient options after ambiguous spreads and before connect(). "
  + "Commit the changes and rerun the same preflight command before rebuilding and redeploying through the authorized workflow. Verify the served bundle and first authorized snapshot in Preview. "
  + "Guard v2 and browser membership packaging are separate checks. For a verified legacy-only host, omit the option and verify that its legacy observation and acknowledgement requirements are supported. "
  + "Declare the verified Play target in randseed.quality.json with numeric targetObservationProtocol: 1 or 2. Never select legacy just to pass.";
const RETEST = "Commit the changes and rerun preflight. Rebuild and redeploy through the authorized workflow, then verify the served bundle and first authorized snapshot in Preview. Guard v2 and Room membership packaging are separate checks.";

function splitOptions(code, start) {
  const stack = [];
  const fields = [];
  const limit = Math.min(code.length, start + MAX_OPTIONS_LENGTH);
  let field = start;
  for (let offset = start; offset < limit; offset++) {
    const char = code[offset];
    if (char === "/") return null;
    if (!stack.length && (char === "," || char === "}")) {
      fields.push([field, offset]);
      if (char === "}") return { fields, end: offset + 1 };
      field = offset + 1;
      continue;
    }
    if (CLOSING[char]) stack.push(CLOSING[char]);
    if (")]}".includes(char) && stack.pop() !== char) return null;
  }
  return null;
}

function knownUnrelatedFields(body) {
  return body.split(",").every(part => {
    const field = part.trim();
    if (!field) return true;
    const name = SIMPLE_FIELD.exec(field)?.[1];
    return name !== undefined && name !== FIELD;
  });
}

function safeSpread(field) {
  const direct = DIRECT_SPREAD.exec(field);
  if (direct) return knownUnrelatedFields(direct[1]);
  const conditional = CONDITIONAL_SPREAD.exec(field);
  return conditional !== null && conditional.slice(1).every(knownUnrelatedFields);
}

function fieldValue(masked, raw) {
  const code = masked.trim().replace(/\s+as\s+const$/, "");
  if (NUMBER.test(code)) return Number(code) === 2 ? "v2" : "wrong";
  if (/^(?:null|true|false)$/.test(code) || (!code && /^\s*['"]/.test(raw))) return "wrong";
  return "uncertain";
}

function inspectField(snapshot, [start, end], strict) {
  const masked = snapshot.code.slice(start, end);
  const field = masked.trim();
  if (field.startsWith("...")) return safeSpread(field) ? undefined : "uncertain";
  if (field.startsWith("[") || (strict && (field.split(":", 1)[0].includes("\\") || /^__proto__\s*:/.test(field)))) return "uncertain";
  const raw = snapshot.source.slice(start, end);
  const key = /^\s*observationProtocol\s*:/.exec(masked);
  if (key) return fieldValue(masked.slice(key[0].length), raw.slice(key[0].length));
  const quoted = /^\s*:/.exec(masked);
  if (quoted) {
    const name = /(['"])([A-Za-z_$][\w$]*)\1\s*$/.exec(raw.slice(0, quoted[0].length - 1))?.[2];
    if (!name || (strict && name === "__proto__")) return "uncertain";
    return name === FIELD ? fieldValue(masked.slice(quoted[0].length), raw.slice(quoted[0].length)) : undefined;
  }
  if (/^(?:(?:get|set|async)\s+)?observationProtocol\b/.test(field)) return "uncertain";
}

function optionEvidence(snapshot, args, strict) {
  const { code } = snapshot;
  const option = /\s*([({)])/y;
  option.lastIndex = args;
  const first = option.exec(code)?.[1];
  if (first === ")") return "absent";
  if (first !== "{") return "uncertain";
  const object = splitOptions(code, option.lastIndex);
  if (!object || !/^\s*,?\s*\)/.test(code.slice(object.end))) return "uncertain";
  return object.fields.reduce((outcome, field) => inspectField(snapshot, field, strict) ?? outcome, "absent");
}

function observationStatus(evidence, target) {
  if (target === undefined) return evidence === "v2" ? "PASS" : "UNVERIFIED";
  if (evidence === "uncertain") return "UNVERIFIED";
  const matches = target === 1 ? evidence === "absent" : evidence === "v2";
  return matches ? "PASS" : "FAIL";
}

function observationAdvice(evidence, target) {
  const shared = { reason: REASONS[evidence], current: CURRENT[evidence] };
  if (target === undefined) return { ...shared, action: ACTION,
    required: "Numeric 2 on a verified Observation v2-required target", suggested: "observationProtocol: 2 if the target requires it" };
  if (target === 1) return { ...shared, required: "Omit the option on the declared legacy target",
    suggested: "Remove observationProtocol and any spread that may supply it",
    action: `Confirm the target Play host uses the legacy observation and acknowledgement requirements. Omit observationProtocol from the RoomClient options, including values supplied by spreads. ${RETEST}` };
  return { ...shared, required: "Numeric 2 on the declared Observation v2 target", suggested: "observationProtocol: 2",
    action: `Use a compatible browser SDK and set numeric observationProtocol: 2 directly in new RoomClient options after ambiguous spreads and before connect(). ${RETEST}` };
}

export function* roomObservationReview(snapshots, target) {
  for (const snapshot of snapshots) {
    for (const { sdk, index, args } of sdkConstructions(snapshot)) {
      if (sdk !== "RoomClient") continue;
      const evidence = optionEvidence(snapshot, args, target !== undefined);
      const status = observationStatus(evidence, target);
      yield { snapshot, index, status, ...(status !== "PASS" && observationAdvice(evidence, target)) };
    }
  }
}
