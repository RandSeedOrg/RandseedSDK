import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { readRegularFile } from "./quality-plan.mjs";

const MODULE = /^(?:[a-z0-9_][a-z0-9_.-]*\/)*[a-z0-9_][a-z0-9_.-]*\.(?:[cm]?[jt]s|[jt]sx)$/i;
const TEST_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures|__fixtures__|mock|mocks|__mocks__|examples?|samples?|node_modules|vendor|third_party|build|dist|out|target|public|static)(?:\/|\.)|\.(?:test|spec|generated|d)\.[^.]+$/i;
const IMPORTS = /(?:^|\n)[ \t]*(?:import\s+(?:(?:[^;'"\r\n]{0,300}\s+from\s*)?)|export\s*\{[^}]{0,300}\}\s*from\s*)(['"])([^'"\r\n]{1,240})\1/g;
const SAFE_KEY = /^(?:\$playerId|\$itemId|[A-Za-z0-9_.:-]{1,128})$/;
const DATA_COLLECTION = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const DATA_ID = /^(?:\$playerId|\$itemId|[A-Za-z0-9._:-]{1,256})$/;
const FACTORY_NAME = /^[A-Za-z_$][\w$]{0,127}$/;
const MAX_SOURCE_BYTES = 128 * 1024;
const MAX_MODULES = 32;
const MAX_DEPTH = 4;
const MAX_LOCAL_IMPORTS = 24;
const MAX_ATOMIC = 18_446_744_073_709_551_615n;
const DEFAULT_PRODUCT = Object.freeze({
  itemId: "health-potion", name: "Health Potion", currency: "gcoin", amountAtomic: "250000",
});

function dataRecord(value, allowed) {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.entries(Object.getOwnPropertyDescriptors(value))
    .every(([key, entry]) => allowed.includes(key) && Object.hasOwn(entry, "value"));
}

function knownProduct(value) {
  if (value === undefined) return DEFAULT_PRODUCT;
  if (!dataRecord(value, ["itemId", "name", "currency", "amountAtomic"])) return;
  if (!validText(value.itemId, 128) || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value.itemId)
    || !validText(value.name, 320) || [...value.name].length > 160) return;
  if (!["gcoin", "bonus"].includes(value.currency)) return;
  if (typeof value.amountAtomic !== "string" || !/^[1-9][0-9]{0,19}$/.test(value.amountAtomic)
    || BigInt(value.amountAtomic) > MAX_ATOMIC) return;
  return { ...value };
}

function validText(value, length) {
  return typeof value === "string" && value.length > 0 && value.length <= length
    && value === value.trim() && !/\p{Cc}/u.test(value);
}

function productionModule(file) {
  return typeof file === "string" && file.length <= 240 && MODULE.test(file) && !TEST_FILE.test(file);
}

function inventoryProjection(value) {
  if (!dataRecord(value, ["key", "collection", "id", "path"])) return;
  if (!Array.isArray(value.path) || value.path.length > 8) return;
  if (!value.path.every(part => typeof part === "string" && SAFE_KEY.test(part)
    && ![".", "..", "__proto__", "constructor", "prototype"].includes(part))) return;
  const path = [...value.path];
  if (Object.hasOwn(value, "key")) {
    if (Object.hasOwn(value, "collection") || Object.hasOwn(value, "id")) return;
    if (validText(value.key, 128) && SAFE_KEY.test(value.key)) return { key: value.key, path };
    return;
  }
  if (typeof value.collection === "string" && DATA_COLLECTION.test(value.collection)
    && !value.collection.startsWith("platform_") && typeof value.id === "string" && DATA_ID.test(value.id)) {
    return { collection: value.collection, id: value.id, path };
  }
}

function parseBinding(selected) {
  if (!dataRecord(selected, ["module", "factory", "inventory", "product", "grantUnits"])) return;
  if (!productionModule(selected.module) || typeof selected.factory !== "string" || !FACTORY_NAME.test(selected.factory)) return;
  const inventory = inventoryProjection(selected.inventory);
  const product = knownProduct(selected.product);
  const grantUnits = selected.grantUnits ?? 1;
  if (!inventory || !product || !Number.isSafeInteger(grantUnits) || grantUnits <= 0) return;
  return { module: selected.module, factory: selected.factory, inventory, product, grantUnits };
}

function linkedModules(root, file) {
  const source = readRegularFile(root, file, MAX_SOURCE_BYTES);
  if (source.issue) return;
  const code = new TextDecoder("utf-8", { fatal: true }).decode(source.contents);
  const linked = [];
  for (const [, , entry] of code.matchAll(IMPORTS)) {
    if (/^(?:\/|file:|[a-z]:\\)/i.test(entry)) return;
    if (!entry.startsWith("./") && !entry.startsWith("../")) continue;
    const target = posix.normalize(posix.join(posix.dirname(file), entry));
    if (!productionModule(target) || linked.length >= MAX_LOCAL_IMPORTS) return;
    linked.push(target);
  }
  return linked;
}

function purchaseModuleIsReachable(root, file, paymentModules) {
  if (!Array.isArray(paymentModules) || !paymentModules.length) return false;
  const recognized = new Set(paymentModules);
  const visited = new Set();
  const next = [{ file, depth: 0 }];
  for (const { file: candidate, depth } of next) {
    if (visited.has(candidate)) continue;
    if (visited.size >= MAX_MODULES || depth > MAX_DEPTH) return false;
    const linked = linkedModules(root, candidate);
    if (!linked) return false;
    visited.add(candidate);
    for (const module of linked) next.push({ file: module, depth: depth + 1 });
  }
  return [...recognized].every(module => visited.has(module));
}

export async function loadPaymentBinding(root, selected, paymentModules) {
  const binding = parseBinding(selected);
  if (!binding) return;
  try {
    if (!purchaseModuleIsReachable(root, binding.module, paymentModules)) return;
    const module = await import(pathToFileURL(join(root, binding.module)).href);
    const factory = module[binding.factory];
    if (typeof factory === "function") return { ...binding, create: factory };
  } catch {
    // The report contains a fixed diagnostic; it never includes loader errors or specifiers.
  }
}
