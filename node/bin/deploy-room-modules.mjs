// Gamecreator worker/src/sdk_adoption.rs, Open Room browser module candidates.
// This parser accepts ordinary generated HTML and leaves ambiguous syntax unverified.
export const MAX_ROOM_MEMBERSHIP_INDEX_BYTES = 256 * 1024;
const MAX_MODULE_PATHS = 32;
const MAX_PATH_LENGTH = 256;
const HEADER = Buffer.from("X-RandSeed-Room-Membership-V1");
const QUOTES = new Set([0x22, 0x27, 0x60]);
const RAW_TEXT = new Set(["script", "style", "title", "textarea", "xmp", "iframe", "noembed", "noframes"]);
const SPECIAL_CONTEXTS = new Set(["svg", "math", "noscript", "select"]);
const UNSUPPORTED_ELEMENTS = new Set(["plaintext", "frameset"]);
const TAG_NAME = /<(\/?)([a-z][a-z0-9:._-]*)/iy;
const TAG_END = /[\t\n\f\r ]*(\/?)>/y;
const ATTRIBUTE = /[\t\n\f\r ]+([^\t\n\f\r "'<>/=\0]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r "'`=<>]+)))?/y;
const DOCTYPE = /<!doctype[\t\n\f\r ]+html[\t\n\f\r ]*>/iy;
const ASCII_SPACE = /[\t\n\f\r ]+/;
const SPACE = new Set(["\t", "\n", "\f", "\r", " "]);
const RELEVANT_ATTRIBUTES = new Set(["href", "rel", "src", "type"]);
const decoder = new TextDecoder("utf-8", { fatal: true });

function at(pattern, source, offset) {
  pattern.lastIndex = offset;
  return pattern.exec(source);
}

function trimAscii(value) {
  let start = 0;
  let end = value.length;
  while (SPACE.has(value[start])) start++;
  while (end > start && SPACE.has(value[end - 1])) end--;
  return value.slice(start, end);
}

function modulePath(value) {
  if (value === undefined) return null;
  const path = trimAscii(value).replace(/^(?:\/|\.\/)/, "");
  if (path.length > MAX_PATH_LENGTH || /[^A-Za-z0-9._@~/-]/.test(path) ||
      !/\.m?js$/.test(path) ||
      path.split("/").some(part => !part || part === "." || part === "..")) {
    return null;
  }
  return path;
}

function readTag(html, offset) {
  const opening = at(TAG_NAME, html, offset);
  if (!opening) return null;
  const attributes = new Map();
  let cursor = TAG_NAME.lastIndex;
  while (cursor < html.length) {
    const end = at(TAG_END, html, cursor);
    if (end) {
      return {
        tag: opening[2].toLowerCase(), closing: Boolean(opening[1]), selfClosing: Boolean(end[1]),
        attributes, end: TAG_END.lastIndex,
      };
    }
    const attr = at(ATTRIBUTE, html, cursor);
    if (!attr || opening[1]) return null;
    const key = attr[1].toLowerCase();
    if (attributes.has(key) && RELEVANT_ATTRIBUTES.has(key)) return null;
    attributes.set(key, attr[2] ?? attr[3] ?? attr[4] ?? "");
    cursor = ATTRIBUTE.lastIndex;
  }
  return null;
}

function skipComment(html, offset) {
  const start = offset + 4;
  const end = html.indexOf("-->", start);
  if (end === -1 || /^-?>/.test(html.slice(start, start + 2))) return null;
  const contents = html.slice(start, end);
  return contents.includes("<!--") || contents.includes("--!>") ? null : end + 3;
}

function skipRawText(html, token) {
  if (token.selfClosing) return null;
  const end = new RegExp(`</${token.tag}(?=[\\t\\n\\f\\r />])`, "gi");
  end.lastIndex = token.end;
  const close = end.exec(html);
  if (!close || (token.tag === "script" && html.slice(token.end, close.index).includes("<!--"))) return null;
  return readTag(html, close.index)?.end ?? null;
}

function readMarkup(html, offset) {
  if (html.startsWith("<!--", offset)) return { next: skipComment(html, offset) };
  if (at(DOCTYPE, html, offset)) return { next: DOCTYPE.lastIndex };
  if (!/[a-z!/?]/i.test(html[offset + 1] ?? "")) return { next: offset + 1 };
  const token = readTag(html, offset);
  return { token, next: token?.end ?? null };
}

function skipSpecialContext(html, outer) {
  if (outer.selfClosing) return outer.tag === "svg" || outer.tag === "math" ? outer.end : null;
  let offset = outer.end;
  while ((offset = html.indexOf("<", offset)) !== -1) {
    const { token, next } = readMarkup(html, offset);
    if (next === null) return null;
    if (token?.closing && token.tag === outer.tag) return next;
    if (token && !token.closing && (SPECIAL_CONTEXTS.has(token.tag) || RAW_TEXT.has(token.tag) ||
        UNSUPPORTED_ELEMENTS.has(token.tag) || ["link", "base", "template"].includes(token.tag))) {
      return null;
    }
    offset = next;
  }
  return null;
}

function collectModule(token, paths) {
  const { tag, attributes } = token;
  if (tag === "base" && attributes.has("href")) return "BASE_HREF_UNSUPPORTED";
  if (tag === "template") return "TEMPLATE_UNSUPPORTED";
  if (UNSUPPORTED_ELEMENTS.has(tag)) return "HTML_UNCERTAIN";
  if (tag !== "script" && tag !== "link") return null;

  const mode = attributes.get(tag === "script" ? "type" : "rel") ?? "";
  if (mode.includes("&")) return "HTML_UNCERTAIN";
  const entry = tag === "script" && trimAscii(mode).toLowerCase() === "module";
  const preload = tag === "link" && mode.toLowerCase().split(ASCII_SPACE).includes("modulepreload");
  if (!entry && !preload) return null;
  const source = attributes.get(entry ? "src" : "href");
  if (source?.includes("&") && !/[?:]/.test(source)) return "HTML_UNCERTAIN";
  const path = modulePath(source);
  if (!path) return null;
  if (paths.size === MAX_MODULE_PATHS && !paths.has(path)) return "MODULE_LIMIT_EXCEEDED";
  paths.set(path, paths.get(path) === true || entry);
  return null;
}

function readModulePaths(html) {
  const paths = new Map();
  let offset = 0;
  while ((offset = html.indexOf("<", offset)) !== -1) {
    const { token, next } = readMarkup(html, offset);
    offset = next;
    if (token && !token.closing) {
      const reason = collectModule(token, paths);
      if (reason) return { reason };
      if (SPECIAL_CONTEXTS.has(token.tag)) offset = skipSpecialContext(html, token);
      if (RAW_TEXT.has(token.tag)) offset = skipRawText(html, token);
    }
    if (offset === null) return { reason: "HTML_UNCERTAIN" };
  }
  return [...paths.values()].some(entry => entry) ? { paths } : { reason: "MODULE_ENTRY_MISSING" };
}

export function roomMembershipModulePaths(bytes) {
  if (bytes.byteLength > MAX_ROOM_MEMBERSHIP_INDEX_BYTES) return { reason: "INDEX_TOO_LARGE" };
  let html;
  try {
    html = decoder.decode(bytes);
  } catch {
    return { reason: "INDEX_INVALID_UTF8" };
  }
  if (html.includes("\0")) return { reason: "HTML_UNCERTAIN" };
  return readModulePaths(html);
}

export function hasRoomMembershipBrowserMarker(bytes) {
  let from = 0;
  while ((from = bytes.indexOf(HEADER, from)) !== -1) {
    const quote = bytes[from - 1];
    if (QUOTES.has(quote) && bytes[from + HEADER.length] === quote) return true;
    from += HEADER.length;
  }
  return false;
}
