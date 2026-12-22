import { posix } from "node:path";
import { callableBody, directIo, matchingEnd, withoutNestedFunctions } from "./quality-room-source.mjs";

const MAX_SYMBOLS = 128;
const MAX_HOPS = 4;
const MAX_VISITS = 24;
const MAX_AWAITS = 64;
const NAMED_IMPORT = /^import\s+(?:type\s+)?\{([\w$ ,\r\n\t]+)\}\s*from\b/gm;
const DECLARATION = /^(export[ \t]+)?(?:(?:async[ \t]+)?function[ \t]+([\w$]+)\s*\(|class[ \t]+([\w$]+)\s*\{)/gm;
const METHOD = /^[ \t]*(?:(?:private|protected|public|async)[ \t]+)*([\w$]+)\s*\(/gm;
const AWAIT = /\bawait\s+([\w$]+)(?:\s*\.\s*([\w$]+))?\s*(?=\()/g;
const BINDING = /\b(?:const|let|var|class|function)\s+([\w$]+)\b/g;

function register(map, key, value) {
  map.set(key, map.has(key) ? null : value);
}

function readImports(file, source, code, modules) {
  const imports = new Map();
  let count = 0;
  for (const match of code.matchAll(NAMED_IMPORT)) {
    if (++count > MAX_SYMBOLS) break;
    const tail = source.slice(match.index + match[0].length, match.index + match[0].length + 300);
    const specifier = /^\s*(['"])(\.{1,2}\/[a-z0-9_./-]+)\1/i.exec(tail)?.[2];
    const target = specifier && posix.join(posix.dirname(file), specifier);
    if (!modules.has(target)) continue;
    for (const part of match[1].split(",").slice(0, MAX_SYMBOLS)) {
      const name = /^(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part.trim());
      if (name) register(imports, name[2] ?? name[1], { file: target, name: name[1] });
    }
  }
  return imports;
}

function typeBindings(code, paren, end) {
  const types = new Map();
  let start = paren + 1;
  for (let cursor = start; cursor < end; cursor += 1) {
    if ("({[<".includes(code[cursor])) {
      const close = matchingEnd(code, cursor, end);
      if (close < 0) return new Map();
      cursor = close - 1;
      continue;
    }
    if (code[cursor] !== "," && cursor !== end - 1) continue;
    const param = /^\s*([\w$]+)\s*\??(?:\s*:\s*([\w$]+)\s*(?=$|=))?/.exec(code.slice(start, cursor));
    if (param) register(types, param[1], param[2] ?? null);
    start = cursor + 1;
  }
  return types;
}

function entry(code, openParen, limit = code.length) {
  const block = callableBody(code, openParen);
  if (!block || block.end > limit) return null;
  return { ...block, openParen, types: typeBindings(code, openParen, block.paramsEnd) };
}

function classMethods(code, open, end) {
  const methods = new Map();
  const pattern = new RegExp(METHOD);
  pattern.lastIndex = open + 1;
  let count = 0;
  for (let match = pattern.exec(code); match && match.index < end && count++ < MAX_SYMBOLS; match = pattern.exec(code)) {
    const method = entry(code, pattern.lastIndex - 1, end);
    if (!method) continue;
    pattern.lastIndex = method.end;
    register(methods, match[1], method);
  }
  return methods;
}

function readSymbols(code) {
  const symbols = new Map();
  const pattern = new RegExp(DECLARATION);
  let count = 0;
  for (let match = pattern.exec(code); match && count++ < MAX_SYMBOLS; match = pattern.exec(code)) {
    const open = pattern.lastIndex - 1;
    const member = match[2] ? entry(code, open) : null;
    const end = member?.end ?? (match[3] ? matchingEnd(code, open) : -1);
    if (end < 0) continue;
    const body = member ? { member } : { methods: classMethods(code, open, end) };
    register(symbols, match[2] ?? match[3], { exported: Boolean(match[1]), ...body });
    pattern.lastIndex = end;
  }
  return symbols;
}

function reference(modules, module, name) {
  if (module.symbols.has(name)) return { module, symbol: module.symbols.get(name) };
  const binding = module.imports.get(name);
  if (!binding) return {};
  const target = modules.get(binding.file);
  const symbol = target.symbols.get(binding.name);
  return symbol?.exported ? { module: target, symbol } : {};
}

function resolve(modules, frame, name, method) {
  if (frame.shadowed.has(name)) return null;
  if (!method && frame.types.has(name)) return null;
  const ref = reference(modules, frame.module, method ? frame.types.get(name) : name);
  const target = method ? ref.symbol?.methods?.get(method) : ref.symbol?.member;
  return target ? { module: ref.module, target } : null;
}

function examine(modules, frame, hops, budget) {
  if (++budget.visits > MAX_VISITS || hops > MAX_HOPS) return null;
  const direct = directIo(frame.body).next().value;
  if (direct) return { module: frame.module, index: frame.start + direct.index, operation: direct.operation };
  for (const call of awaitCalls(frame.body)) {
    const target = resolve(modules, frame, call[1], call[2]);
    if (!target || budget.seen.has(target.target)) continue;
    budget.seen.add(target.target);
    const resolved = examine(modules, callFrame(target.module, target.target), hops + 1, budget);
    if (resolved) return resolved;
  }
  return null;
}

function shadowedNames(code) {
  return new Set(Array.from(code.matchAll(BINDING), match => match[1]));
}

function callFrame(module, block, inherited = []) {
  const original = module.code.slice(block.start, block.end - 1);
  return {
    module, start: block.start,
    body: block.body ?? withoutNestedFunctions(original),
    types: new Map([...inherited, ...block.types]),
    shadowed: shadowedNames(original),
  };
}

function* awaitCalls(body) {
  let count = 0;
  for (const call of body.matchAll(AWAIT)) {
    if (++count > MAX_AWAITS) return;
    yield call;
  }
}

export function createLinks(files) {
  const modules = new Map();
  for (const { file, source, code } of files) modules.set(file, { file, source, code });
  for (const module of modules.values()) {
    module.symbols = readSymbols(module.code);
    module.imports = readImports(module.file, module.source, module.code, modules);
  }
  return (file, block, emit) => {
    const module = modules.get(file);
    const container = [...module.symbols.values()].find(symbol =>
      symbol?.member?.start <= block.start && symbol.member.end >= block.end);
    const types = typeBindings(module.code, block.openParen, block.paramsEnd);
    const frame = callFrame(module, { ...block, types }, container?.member?.types);
    if (container) {
      for (const name of shadowedNames(module.code.slice(container.member.start, block.start))) {
        frame.shadowed.add(name);
      }
    }
    for (const call of awaitCalls(frame.body)) {
      const target = resolve(modules, frame, call[1], call[2]);
      if (!target) continue;
      const found = examine(modules, callFrame(target.module, target.target), 1,
        { seen: new Set([target.target]), visits: 0 });
      if (found) emit(frame.start + call.index, found);
    }
  };
}
