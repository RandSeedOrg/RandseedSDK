const CRATE = "randseed-game-sdk";
const MANIFEST = "Cargo.toml";
const LOCKFILE = "Cargo.lock";
const GIT = "https://github.com/RandSeedOrg/RandseedSDK.git";
const SOURCE = /^https:\/\/github\.com\/RandSeedOrg\/RandseedSDK(?:\.git)?$/i;
const LOCK_SOURCE = /^git\+([^?#]+)(?:\?(branch=main|rev=[a-fA-F0-9]{40}))?#([a-fA-F0-9]{40})$/;
const SHA = /^[a-fA-F0-9]{40}$/;
const TOKENS = /"(?:[^"\\]|\\.)*"|'[^']*'|[#{}\[\]"']/g;
const FIELD = /^([\w-]+|"[\w-]+"|'[\w-]+')\s*=\s*(\S.*?)\s*$/;
const SIMPLE_STRING = /^(?:"([^"\\]*)"|'([^']*)')$/;
const TABLE_KEY = /^(?:[\w-]+|"[^"\\]+"|'[^']+')(?:\s*\.\s*(?:[\w-]+|"[^"\\]+"|'[^']+'))*$/;
const MAX_DEPTH = 16;
const MAX_MANIFEST_BYTES = 128 * 1024;
const REFRESH = "Review the SDK declaration and update Cargo.lock in a trusted checkout. Verify with cargo build --locked and commit both Cargo files.";

function string(value) {
  const match = SIMPLE_STRING.exec(value ?? "");
  return match?.[1] ?? match?.[2];
}

function stripComment(line, stack) {
  for (const match of line.matchAll(TOKENS)) {
    const token = match[0];
    if (token === "#") return line.slice(0, match.index);
    if (line.startsWith('"""', match.index) || line.startsWith("'''", match.index)) return null;
    if (token === '"' || token === "'") return null;
    if (token === "[" || token === "{") stack.push(token);
    if (token === "]" && stack.pop() !== "[") return null;
    if (token === "}" && stack.pop() !== "{") return null;
    if (stack.length > MAX_DEPTH) return null;
  }
  return line;
}

function records(source) {
  const result = [];
  const stack = [];
  let pending = "";
  let start = 0;
  for (const [index, line] of source.split(/\r\n?|\n/).entries()) {
    const content = stripComment(line, stack);
    if (content === null) return null;
    if (!pending) start = index + 1;
    pending += content.trim() + " ";
    if (stack.length) continue;
    if (pending.trim()) result.push({ text: pending.trim(), line: start });
    pending = "";
  }
  return stack.length ? null : result;
}

function header(text) {
  const array = /^\[\[([\w.-]+)\]\]$/.exec(text);
  const table = /^\[([^\[\]]+)\]$/.exec(text);
  const name = (array?.[1] ?? table?.[1])?.trim();
  if (!name || !TABLE_KEY.test(name)) return null;
  const normalized = name.replace(/(["'])([\w-]+)\1/g, "$2").replace(/\s*\.\s*/g, ".");
  return { name: normalized, array: Boolean(array), fields: new Map() };
}

function tables(source) {
  const rows = records(source);
  if (!rows) return null;
  const root = { name: "", fields: new Map() };
  const result = [root];
  const names = new Set();
  let current = root;
  for (const row of rows) {
    const next = header(row.text);
    if (next) {
      if (!next.array && names.has(next.name)) return null;
      if (!next.array) names.add(next.name);
      result.push(next);
      current = next;
      continue;
    }
    const field = FIELD.exec(row.text);
    if (!field) return null;
    const name = string(field[1]) ?? field[1];
    if (current.fields.has(name)) return null;
    current.fields.set(name, { value: field[2], line: row.line });
  }
  return result;
}

function inlineFields(dependency) {
  if (!dependency.value.startsWith("{") || !dependency.value.endsWith("}")) return null;
  const fields = new Map();
  const literal = /\s*([\w-]+)\s*=\s*("[^"\\]*"|'[^']*')\s*(,\s*|$)/y;
  const body = dependency.value.slice(1, -1);
  while (literal.lastIndex < body.length) {
    const match = literal.exec(body);
    if (!match || fields.has(match[1])) return null;
    if (match[3] && literal.lastIndex === body.length) return null;
    fields.set(match[1], { value: match[2], line: dependency.line });
  }
  return fields;
}

function unsupportedDependency(section) {
  const name = section.name;
  if (name === "workspace" || name.startsWith("workspace.")) return true;
  if (!/(?:^|\.)(?:dependencies|dev-dependencies|build-dependencies)(?:\.|$)/.test(name)) return false;
  if (name === "dependencies") return [...section.fields].some(([key, field]) =>
    key !== CRATE && /\bpackage\s*=\s*["']randseed-game-sdk["']/.test(field.value));
  if (name === `dependencies.${CRATE}`) return false;
  return name.endsWith(`.${CRATE}`) || section.fields.has(CRATE) ||
    [...section.fields.values()].some(field => string(field.value) === CRATE ||
      /\bpackage\s*=\s*["']randseed-game-sdk["']/.test(field.value));
}

function declaration(source) {
  const sections = tables(source);
  if (!sections || sections.some(unsupportedDependency)) return undefined;
  const dependencies = sections.find(section => section.name === "dependencies");
  const inline = dependencies?.fields.get(CRATE);
  const section = sections.find(item => item.name === `dependencies.${CRATE}`);
  if (dependencies?.array || section?.array || (inline && section)) return undefined;
  if (!inline && !section) return null;
  if (sections.some(item => /^(?:patch|replace)(?:\.|$)/.test(item.name))) return undefined;
  const fields = section?.fields ?? inlineFields(inline);
  if (!fields || [...fields.keys()].some(key => !["git", "rev", "branch"].includes(key))) return undefined;
  const git = fields.get("git");
  if (!SOURCE.test(string(git?.value) ?? "")) return undefined;
  const rev = string(fields.get("rev")?.value);
  const branch = string(fields.get("branch")?.value);
  if (fields.has("rev") && (!SHA.test(rev ?? "") || fields.has("branch"))) return undefined;
  if (fields.has("branch") && branch !== "main") return undefined;
  return { line: git.line, query: rev ? `rev=${rev.toLowerCase()}` : branch ? "branch=main" : "", rev: rev?.toLowerCase() };
}

function lockPackage(source) {
  const sections = tables(source);
  if (!sections) return undefined;
  const root = sections[0].fields;
  if (root.size !== 1 || !/^[34]$/.test(root.get("version")?.value ?? "")) return undefined;
  const packages = sections.slice(1);
  if (packages.some(item => !item.array || item.name !== "package" ||
    !string(item.fields.get("name")?.value) || !string(item.fields.get("version")?.value))) return undefined;
  const matches = packages.filter(item => string(item.fields.get("name").value) === CRATE);
  if (matches.length > 1) return undefined;
  return matches[0] ?? null;
}

function warn(report, file, line, code, reason, action) {
  report.fixes.push({ kind: "warning", code, file, field: CRATE, ...(line ? { line } : {}), reason, action });
}

function verifyLock(wanted, locked, report) {
  const field = locked?.fields.get("source");
  const value = string(field?.value);
  if (field && value === undefined) {
    warn(report, LOCKFILE, field.line, "SDK_PIN_EVIDENCE_UNAVAILABLE",
      "The Cargo lock does not identify a readable Rust SDK source.", REFRESH);
    return "UNVERIFIED";
  }
  const match = LOCK_SOURCE.exec(value ?? "");
  if (match && SOURCE.test(match[1]) && (match[2] ?? "").toLowerCase() === wanted.query &&
      (!wanted.rev || match[3].toLowerCase() === wanted.rev)) return "PASS";
  warn(report, LOCKFILE, field?.line, "SDK_LOCK_PIN_MISMATCH",
    "The Cargo lock does not contain the expected official SDK source and exact resolved revision.", REFRESH);
  return "FAIL";
}

export function inspectCargo(root, readText, report) {
  const manifest = readText(root, MANIFEST, MAX_MANIFEST_BYTES);
  if (manifest === undefined) return null;
  const wanted = typeof manifest === "string" ? declaration(manifest) : undefined;
  if (wanted === null) return null;
  if (!wanted) {
    warn(report, MANIFEST, undefined, "SDK_PIN_EVIDENCE_UNAVAILABLE",
      "Could not verify an unambiguous root Cargo dependency on the Rust SDK.",
      `Review the dependency on ${GIT} and verify its exact resolution in Cargo.lock manually.`);
    return "UNVERIFIED";
  }
  const lock = readText(root, LOCKFILE);
  const locked = typeof lock === "string" ? lockPackage(lock) : undefined;
  if (locked === undefined) {
    warn(report, LOCKFILE, undefined, "SDK_PIN_EVIDENCE_UNAVAILABLE",
      "A readable Cargo.lock with an unambiguous Rust SDK entry is required.", REFRESH);
    return "UNVERIFIED";
  }
  return verifyLock(wanted, locked, report);
}
