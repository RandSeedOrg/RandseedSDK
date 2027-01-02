const ROUTE = "/authorizeLobbyEntry";
const MAX_REQUEST_BYTES = 1024 * 1024;
// The Node SDK's exact boolean reply is short. Allow whitespace within this limit.
const MAX_DECISION_BYTES = 1024;
const SYNTHETIC_ACTOR = "0".repeat(64);
const SYNTHETIC_MATCH = "0".repeat(32);
const PLAYER_ID = /^[0-9a-f]{64}$/;

function requestBody(config, state) {
  const playerId = config.players.find(id => PLAYER_ID.test(id)) ?? SYNTHETIC_ACTOR;
  return {
    input: { playerId, reference: SYNTHETIC_MATCH, operationId: `preflight:${config.matchId}` },
    state,
  };
}

function httpFailure(status) {
  if ([404, 405, 501].includes(status)) return "unsupported";
  if ([408, 429].includes(status)) return "unavailable";
  return status === 500 || status >= 200 && status < 500 ? "invalid" : "unavailable";
}

async function boundedDecision(response) {
  const parts = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > MAX_DECISION_BYTES) return;
    parts.push(chunk);
  }
  return Buffer.concat(parts, bytes);
}

function validateReply(body, readDecision) {
  if (!body) return "invalid";
  try {
    const contents = new TextDecoder("utf-8", { fatal: true }).decode(body);
    readDecision(JSON.parse(contents));
    return "verified";
  } catch {
    return "invalid";
  }
}

export async function probeLobbyEntry(call, config, state) {
  try {
    const body = requestBody(config, state);
    if (Buffer.byteLength(JSON.stringify(body)) > MAX_REQUEST_BYTES) return "unavailable";
    const { readLobbyEntryDecision } = await import("../dist/lobby-entry.js");
    const response = await call(ROUTE, body);
    if (response.statusCode !== 200) {
      response.destroy();
      return httpFailure(response.statusCode);
    }
    return validateReply(await boundedDecision(response), readLobbyEntryDecision);
  } catch {
    return "unavailable";
  }
}
