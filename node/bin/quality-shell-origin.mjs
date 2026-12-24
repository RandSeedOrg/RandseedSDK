import { inspectOriginBindings } from "./quality-shell-bindings.mjs";
import { matchingEnd } from "./quality-room-source.mjs";

const MAX_EXPRESSION = 8_192;
const TRIVIA = /^(?:(?:\s+)|(?:\/\/[^\r\n]*)|(?:\/\*[\s\S]*?\*\/))*/;
const OVERRIDE = "SOURCE_SHELL_ORIGIN_OVERRIDE";
const UNVERIFIED = "SOURCE_SHELL_ORIGIN_UNVERIFIED";
const RUNTIME_ACTION = 'Omit hostOrigin and keep other supported options. In game readiness mode, use new RuntimeClient({ readinessMode: "game" }).';
const BRIDGE_ACTION = "Create the bridge with new AgentGameBridge(gameId, undefined, adapter).";
const PRIVATE_ACTION = "Remove the direct read of private Shell connection metadata. Let the browser SDK use the authenticated document channel.";
const RETEST = "Commit the repair, rerun preflight, and verify the affected capability in authorized Preview.";

export function splitFields(code, start, closing) {
  const limit = Math.min(code.length, start + MAX_EXPRESSION);
  const fields = [];
  let field = start;
  for (let index = start; index < limit; index++) {
    const char = code[index];
    if (char === closing) return [...fields, [field, index]];
    if (char === ",") {
      fields.push([field, index]);
      field = index + 1;
      continue;
    }
    if ("/)]}".includes(char)) return null;
    if (!"([{".includes(char)) continue;
    const end = matchingEnd(code, index, limit);
    if (end < 0) return null;
    index = end - 1;
  }
  return null;
}

export function optionFields(snapshot, [start, end], name) {
  const code = snapshot.code.slice(start, end);
  const open = /^\s*\{/.exec(code);
  if (!open) return null;
  const objectStart = start + open[0].length - 1;
  const objectEnd = matchingEnd(snapshot.code, objectStart, end);
  if (objectEnd < 0 || !/^\s*(?:as\s+const\s*)?$/.test(snapshot.code.slice(objectEnd, end))) return null;
  const fields = splitFields(snapshot.code, objectStart + 1, "}");
  return fields?.map(field => classifyField(snapshot, field, name)) ?? null;
}

function classifyField({ code, source }, [start, end], name) {
  const masked = code.slice(start, end);
  const raw = source.slice(start, end);
  const prefix = TRIVIA.exec(raw)[0].length;
  const plain = /^\s*([\w$]+)\s*:/.exec(masked);
  if (plain?.[1] === name) {
    return { index: start + prefix, value: [start + plain[0].length, end] };
  }
  const quoted = /^(['"])([\w$]+)\1\s*:/.exec(raw.slice(prefix));
  if (quoted?.[2] === name) {
    return { index: start + prefix, value: [start + prefix + quoted[0].length, end] };
  }
  if (masked.trim() === name) return { index: start + prefix, value: [start + prefix, end] };
  const computed = /^\[\s*(['"])([\w$]+)\1\s*\]\s*:/.exec(raw.slice(prefix));
  if (computed) return computed[2] === name ? { index: start + prefix, value: [start + prefix + computed[0].length, end] } : null;
  if (/^\s*(?:\.\.\.|\[|__proto__\s*:)/.test(masked) ||
    new RegExp(`^\\s*(?:(?:get|set|async)\\s+)?${name}\\s*\\(`).test(masked)) {
    return { index: start + prefix, ...(masked.trimStart().startsWith("...") && { spread: [start + prefix + 3, end] }) };
  }
  return null;
}

export function expression(snapshot, [start, end]) {
  const raw = snapshot.source.slice(start, end);
  return raw.slice(TRIVIA.exec(raw)[0].length).trim();
}

export function defaultExpression(snapshot, [start, end]) {
  return /^(?:undefined|void\s+0)$/.test(snapshot.code.slice(start, end).trim());
}

export function expandedFields(snapshot, span, resolve, name, depth = 0) {
  return optionFields(snapshot, resolve(span), name)?.flatMap(field => {
    if (!field) return [];
    if (field.spread && depth < 3) return expandedFields(snapshot, field.spread, resolve, name, depth + 1) ?? [field];
    return [field];
  });
}

function inspectRuntime(snapshot, fields, resolve) {
  const first = fields[0];
  const raw = expression(snapshot, first);
  if (raw === "" || defaultExpression(snapshot, resolve(first))) return null;
  const options = expandedFields(snapshot, first, resolve, "hostOrigin");
  if (!options) return { index: first[0] };
  const field = options.at(-1);
  if (field?.value && defaultExpression(snapshot, resolve(field.value))) return null;
  return field;
}

function inspectBridge(snapshot, fields, resolve) {
  const [first, second] = fields;
  if (expression(snapshot, first).startsWith("...")) return { index: first[0] };
  if (!second) return null;
  const raw = expression(snapshot, second);
  if (!raw || defaultExpression(snapshot, resolve(second))) return null;
  return { index: second[0] + TRIVIA.exec(snapshot.source.slice(...second))[0].length, ...(!raw.startsWith("...") && { value: second }) };
}

function verdict(snapshot, sdk, { index, value }) {
  const status = value ? "FAIL" : "UNVERIFIED";
  const code = value ? OVERRIDE : UNVERIFIED;
  const reason = value
    ? `This official ${sdk} call supplies an explicit Shell origin override.`
    : `The bounded source scan could not establish whether this official ${sdk} call overrides the Shell origin.`;
  const action = sdk === "RuntimeClient" ? RUNTIME_ACTION : BRIDGE_ACTION;
  return { snapshot, index, status, code, reason, field: "hostOrigin", action: `${action} ${RETEST}` };
}

function shellCall(snapshot, { sdk, args, resolve }) {
  const fields = splitFields(snapshot.code, args, ")");
  const inspect = sdk === "RuntimeClient" ? inspectRuntime : inspectBridge;
  const evidence = fields ? inspect(snapshot, fields, resolve) : { index: args };
  return evidence && { finding: verdict(snapshot, sdk, evidence), value: evidence.value };
}

function reserveOriginSlot(report, fixes, status, limit) {
  if (fixes.length < limit) return true;
  if (status !== "FAIL") return false;
  const observation = "SOURCE_ROOM_OBSERVATION_REVIEW";
  const firstWarning = fixes.findIndex(fix => fix.code === observation && fix.kind === "warning");
  const firstConflict = fixes.findIndex(fix => fix.code === observation && fix.kind === "error");
  const replace = fixes.findLastIndex((fix, index) => {
    if (fix.code === observation) return index !== firstWarning && index !== firstConflict;
    return fix.kind !== "error" && !report.checks?.some(check => check.file === fix.file && check.line === fix.line);
  });
  if (replace < 0) return false;
  fixes.splice(replace, 1);
  return true;
}

export function recordOriginFindings(report, fixes, findings, lineAt, limit) {
  const seen = new Set();
  const sorted = findings.sort((left, right) => Number(right.status === "FAIL") - Number(left.status === "FAIL"));
  for (const { snapshot, index, status, code, reason, field, action } of sorted) {
    const file = snapshot.file;
    const line = lineAt(snapshot.source, index);
    const key = JSON.stringify([code, file, line, field]);
    if (seen.has(key)) continue;
    if (!reserveOriginSlot(report, fixes, status, limit)) break;
    seen.add(key);
    fixes.push({ kind: status === "FAIL" ? "error" : "warning", code, file, line, field, reason, action });
    (report.checks ??= []).push({ stage: "config", status, code, file, line, field, message: `${file}:${line} ${reason}` });
  }
}

export function shellOriginReview(snapshots) {
  const findings = [];
  for (const snapshot of snapshots) {
    const { calls, privateReads } = inspectOriginBindings(snapshot);
    const overrides = [];
    for (const call of calls) {
      if (call.sdk !== "RuntimeClient" && call.sdk !== "AgentGameBridge") continue;
      const result = shellCall(snapshot, call);
      if (!result) continue;
      findings.push(result.finding);
      if (result.value) overrides.push(result.value);
    }
    for (const index of privateReads) {
      if (overrides.some(([start, end]) => start <= index && index < end)) continue;
      findings.push({
        snapshot, index, status: "FAIL", code: OVERRIDE, field: "hostOrigin",
        reason: "This application reads private Shell connection metadata or the document channel directly.",
        action: `${PRIVATE_ACTION} ${RETEST}`,
      });
    }
  }
  return findings;
}
