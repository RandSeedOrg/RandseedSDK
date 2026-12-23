import { posix } from "node:path";

const MAX_REFERENCES = 64;
const LOCAL_EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function hasDeclaredLiteral({ code, source }, name, manifest, imported) {
  const prefix = imported ? "export\\s+" : "(?:export\\s+)?";
  const pattern = new RegExp("^" + prefix + "const\\s+" + escape(name) +
    "\\s*=\\s*new\\s+Set(?:\\s*<[^;\\r\\n]{1,128}>)?\\s*\\(\\s*\\[", "gm");
  const found = pattern.exec(code);
  if (!found || pattern.test(code)) return false;
  const start = found.index + found[0].length;
  const array = /^([^\]]{1,4096})\]\s*\)/.exec(source.slice(start, start + 4096))?.[1];
  if (!array) return false;
  const entries = array.split(",").map(value => value.trim());
  if (!entries.at(-1)) entries.pop();
  const names = entries.map(value => /^(['"])([a-z0-9_]{1,64})\1$/.exec(value)?.[2]);
  return names.length <= MAX_REFERENCES && names.every(Boolean) && names.some(value => manifest.has(value));
}

function namedImport(snapshot, name) {
  const imports = /^import\s+\{([\w$ ,\r\n\t]+)\}\s*from\b/gm;
  let count = 0;
  for (const match of snapshot.code.matchAll(imports)) {
    if (count++ === MAX_REFERENCES) return;
    const binding = match[1].split(",").slice(0, MAX_REFERENCES).map(part =>
      /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part.trim())).find(row => (row?.[2] ?? row?.[1]) === name);
    if (!binding) continue;
    const offset = match.index + match[0].length;
    const target = /^\s*(['"])(\.{1,2}\/[a-z0-9_./-]+)\1/i.exec(snapshot.source.slice(offset, offset + 300))?.[2];
    if (target) return { name: binding[1], path: posix.join(posix.dirname(snapshot.file), target) };
    return;
  }
}

export function createGuardSetReview(snapshots, manifest) {
  const modules = new Map(snapshots.map(snapshot => [snapshot.file, snapshot]));
  return (snapshot, name) => {
    if (hasDeclaredLiteral(snapshot, name, manifest, false)) return true;
    const binding = namedImport(snapshot, name);
    if (!binding) return false;
    const matches = LOCAL_EXTENSIONS.map(ext => modules.get(binding.path + ext)).filter(Boolean);
    return matches.length === 1 && hasDeclaredLiteral(matches[0], binding.name, manifest, true);
  };
}
