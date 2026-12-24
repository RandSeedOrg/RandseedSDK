import { inspectOriginBindings } from "./quality-shell-bindings.mjs";
import { defaultExpression, expandedFields, expression, splitFields } from "./quality-shell-origin.mjs";

const MISMATCH = "SOURCE_PLAY_BASE_URL_MISMATCH";
const UNVERIFIED = "SOURCE_PLAY_BASE_URL_UNVERIFIED";
const PLACEHOLDER = "https://game.example.invalid/preview/fixture/";
const SHELL_DOMAIN = /(?:^|\.)randseed\.org$/i;
const DOCUMENT_ROOT = /^new\s+URL\s*\(\s*(['"`])\.\/\1\s*,\s*(?:(window)\s*\.\s*)?location\s*\.\s*href\s*\)\s*\.\s*href$/;
const LITERAL = /^(['"`])([\s\S]*?)\1$/;
const RETEST = "Commit the repair, rerun preflight, and verify the same-origin game API in authorized Preview.";

function literalUrl(raw) {
  const literal = LITERAL.exec(raw);
  if (!literal || literal[2].includes("\\") || literal[2].includes(literal[1])
    || literal[1] === "`" && literal[2].includes("${")) return;
  return literal[2];
}

function urlStatus(value) {
  const root = new URL(PLACEHOLDER);
  let url;
  try {
    url = new URL(value, root);
  } catch {
    return "FAIL";
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash
    || !url.pathname.endsWith("/") || SHELL_DOMAIN.test(url.hostname)) return "FAIL";
  if (/^\.{1,2}\/*$/.test(value) && url.href === root.href) return "PASS";
  return "UNVERIFIED";
}

function fieldStatus(snapshot, field, { resolve, unbound }) {
  if (!field.value) return "UNVERIFIED";
  const value = resolve(field.value);
  if (defaultExpression(snapshot, value) || snapshot.code.slice(...value).trim() === "null") return "PASS";
  const raw = expression(snapshot, value);
  const root = DOCUMENT_ROOT.exec(raw);
  if (root && unbound("URL", value[0]) && unbound(root[2] ?? "location", value[0])) return "PASS";
  const literal = literalUrl(raw);
  return literal === undefined ? "UNVERIFIED" : urlStatus(literal);
}

function evidence(snapshot, call) {
  const { args, resolve } = call;
  const first = splitFields(snapshot.code, args, ")")?.[0];
  if (!first) return { index: args, status: "UNVERIFIED" };
  if (!expression(snapshot, first) || defaultExpression(snapshot, resolve(first))) return;
  const fields = expandedFields(snapshot, first, resolve, "baseUrl");
  if (!fields) return { index: first[0], status: "UNVERIFIED" };
  const field = fields.at(-1);
  if (field) return { index: field.index, status: fieldStatus(snapshot, field, call) };
}

function playFinding(snapshot, sdk, { index, status }) {
  const code = status === "FAIL" ? MISMATCH : UNVERIFIED;
  const reason = status === "FAIL"
    ? `This official ${sdk} call sets a baseUrl incompatible with a hosted same-origin game root.`
    : `The bounded source scan could not verify that this official ${sdk} call preserves the hosted same-origin game root.`;
  const call = sdk === "RoomClient" ? "new RoomClient(options)" : `${sdk}(options)`;
  const action = `Omit baseUrl from ${call} or use baseUrl: "./" so the request retains the deployed game origin and path. ${RETEST}`;
  return { snapshot, index, status, code, reason, action, field: "baseUrl" };
}

export function* playBaseReview(snapshots) {
  for (const snapshot of snapshots) {
    for (const call of inspectOriginBindings(snapshot).calls) {
      if (call.sdk === "RuntimeClient" || call.sdk === "AgentGameBridge") continue;
      const result = evidence(snapshot, call);
      if (result && result.status !== "PASS") yield playFinding(snapshot, call.sdk, result);
    }
  }
}
