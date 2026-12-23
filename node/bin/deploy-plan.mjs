import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

const MANAGERS = [
  ["pnpm-lock.yaml", "pnpm", "pnpm install --frozen-lockfile"],
  ["yarn.lock", "yarn", "yarn install --frozen-lockfile"],
  ["package-lock.json", "npm", "npm ci"],
];
const BUN_LOCKS = ["bun.lock", "bun.lockb"];
const FIXED_PORT = 8080;
const MAX_IDLE_SECONDS = 21600;
const RUNTIMES = new Set([
  "rust", "go", "golang", "cpp", "c++", "c", "zig", "native",
  "nodejs", "node", "nodejs-22", "node-22", "node22", "nodejs-24",
  "node-24", "node24", "dotnet", "dotnet-8", "dotnet8", "csharp", "c#",
]);
const TIERS = new Set(["lite", "basic", "standard", "standard-1", "standard-2", "standard-3", "standard-4"]);

export const CURRENT_WORKFLOW = { version: 19, roomAllocation: true, browserLimits: { files: 3000, mib: 128 } };
const LEGACY_WORKFLOW = { version: 18, roomAllocation: false, browserLimits: { files: 1999, mib: 100 } };
const WORKFLOWS = new Map([["18", LEGACY_WORKFLOW], ["19", CURRENT_WORKFLOW]]);
const WORKFLOW_MARKER = /^[ \t]*#[ \t]*randseed-workflow-version[ \t]*:[^\r\n]*/gm;

function contradictsWorkflow(profile, contents) {
  // A matching header describes a profile. It provides no template identity.
  const legacyBrowserRules = /^[ \t]*const maxFiles = 2000;[ \t]*\r?$/m.test(contents) &&
    /^[ \t]*const maxBytes = 100 \* 1024 \* 1024;[ \t]*\r?$/m.test(contents);
  const currentBrowserRules = /^[ \t]*const maxFiles = 3000;[ \t]*\r?$/m.test(contents) &&
    /^[ \t]*const maxBytes = 128 \* 1024 \* 1024;[ \t]*\r?$/m.test(contents);
  const allocationReader = /^[ \t]*ROOM_ALLOCATION_POLICY: \$\{\{ steps\.detect_mode\.outputs\.room_allocation_policy \}\}[ \t]*\r?$/m.test(contents);
  const allocationWriter = /^[ \t]*fs\.appendFileSync\(process\.env\.GITHUB_OUTPUT, [^ \r\n]*room_allocation_policy=/m.test(contents);
  if (profile === LEGACY_WORKFLOW) return currentBrowserRules || allocationReader || allocationWriter;
  return legacyBrowserRules || ((currentBrowserRules || allocationReader || allocationWriter) &&
    !(allocationReader && allocationWriter));
}

export function workflowProfile(contents) {
  const markers = contents.match(WORKFLOW_MARKER);
  if (markers?.length !== 1) return null;
  const version = /^# randseed-workflow-version: ([0-9]+)[ \t]*$/.exec(markers[0])?.[1];
  const profile = WORKFLOWS.get(version);
  return profile && !contradictsWorkflow(profile, contents) ? profile : null;
}

class InvalidPlan extends Error {
  constructor(code, message, status = "FAIL") {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function entry(root, path, label) {
  const parts = path.split("/").filter(part => part && part !== ".");
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) return undefined;
    if (info.isSymbolicLink() || (index < parts.length - 1 && !info.isDirectory())) {
      throw new InvalidPlan("CONFIG_PATH_INVALID", `Use regular paths without symbolic links for ${label}.`);
    }
    if (index === parts.length - 1) return info;
  }
}

function regularFile(root, path, label = path) {
  const info = entry(root, path, label);
  if (info && !info.isFile()) {
    throw new InvalidPlan("CONFIG_FILE_INVALID", `Use a regular file for ${label}.`);
  }
  return Boolean(info);
}

function readManifest(root, path) {
  if (!regularFile(root, path)) return undefined;
  const source = readFileSync(join(root, path), "utf8");
  let value;
  try {
    value = JSON.parse(source);
  } catch {
    throw new InvalidPlan("CONFIG_JSON_INVALID", `Provide a valid JSON object in ${path}.`);
  }
  if (!isObject(value)) {
    throw new InvalidPlan("CONFIG_JSON_INVALID", `Provide a valid JSON object in ${path}.`);
  }
  return value;
}

function safePath(path) {
  return typeof path === "string" && Boolean(path.trim()) && !isAbsolute(path) &&
    !path.includes("..") && !/[:\\\u0000-\u001f\u007f]/u.test(path);
}

function frontendPath(root, path) {
  if (!safePath(path) || !path.split("/").some(part => part && part !== ".")) {
    throw new InvalidPlan("FRONTEND_PATH_INVALID", "Use a repository-relative frontend output directory below the game root.");
  }
  const output = entry(root, path, "the frontend output directory");
  if (output && !output.isDirectory()) {
    throw new InvalidPlan("FRONTEND_PATH_INVALID", "Use a directory for frontend output.");
  }
  return path;
}

function backendConfig(root, config, workflow) {
  const { backend, runtime, room } = config;
  const runtimeName = typeof backend?.runtime === "string" ? backend.runtime.trim().toLowerCase() : "";
  const entrypoint = typeof backend?.entrypoint === "string" ? backend.entrypoint.trim() : "";
  const port = backend?.port ?? FIXED_PORT;
  if (!RUNTIMES.has(runtimeName) || backend?.dockerfile) {
    throw new InvalidPlan("BACKEND_RUNTIME_INVALID", "Select a fixed runtime supported by the deployment workflow without a Dockerfile.");
  }
  if (!safePath(entrypoint) || entrypoint.split("/").some(part => !part || part === ".") || entrypoint === "manifest.json") {
    throw new InvalidPlan("BACKEND_ENTRYPOINT_INVALID", "Declare a regular repo-relative backend entrypoint other than manifest.json.");
  }
  if (port !== FIXED_PORT) {
    throw new InvalidPlan("BACKEND_PORT_INVALID", `Use backend port ${FIXED_PORT} for fixed runtimes.`);
  }
  if (runtime?.enableInternet || runtime?.enable_internet) {
    throw new InvalidPlan("BACKEND_NETWORK_INVALID", "Disable Internet access for fixed runtime packages.");
  }
  const tier = runtime?.spec || runtime?.tier || "lite";
  const seconds = runtime?.inactivityTimeoutSeconds ||
    (runtime?.inactivity_timeout_ms ? Math.round(runtime.inactivity_timeout_ms / 1000) : 300);
  if (!TIERS.has(tier) || !Number.isInteger(seconds) || seconds < 1 || seconds > MAX_IDLE_SECONDS) {
    throw new InvalidPlan("BACKEND_SPEC_INVALID", "Use a supported runtime tier and inactivity timeout between 1 and 21600 seconds.");
  }
  if (room !== undefined && (!isObject(room) ||
      Object.keys(room).some(key => key !== "allocationPolicy") ||
      (room.allocationPolicy !== undefined && !["open", "matchmaking"].includes(room.allocationPolicy)))) {
    throw new InvalidPlan("ROOM_POLICY_INVALID", "Declare an optional room.allocationPolicy of open or matchmaking.");
  }
  entry(root, entrypoint, "the backend entrypoint");
  return { runtime: runtimeName, entrypoint, port,
    ...(workflow?.roomAllocation && { allocationPolicy: room?.allocationPolicy ?? "open" }) };
}

function packagePlan(root, pkg) {
  if (typeof pkg.scripts?.build !== "string" || !pkg.scripts.build.trim()) {
    throw new InvalidPlan("BUILD_SCRIPT_MISSING", "Add scripts.build to package.json for the frontend build.");
  }
  if (Object.values(pkg.scripts).some(script =>
    typeof script === "string" && script.includes("/tmp/randseed-backend-package.tar.gz"))) {
    throw new InvalidPlan("CUSTOM_PACKAGE_UNSUPPORTED", "Verify custom backend packaging in the deployment workflow.", "UNVERIFIED");
  }
  const selected = MANAGERS.filter(([lock]) => regularFile(root, lock));
  const bunLocks = BUN_LOCKS.filter(lock => regularFile(root, lock));
  const [, manager, command] = selected[0] ?? [null, "npm", "npm install"];
  const guidance = [`Preflight installs dependencies with ${command}.`];
  if (bunLocks.length && !selected.length) {
    guidance.push("The Bun lockfile is unused. Use package-lock.json to select npm ci.");
  }
  if (selected.length + bunLocks.length > 1) {
    guidance.push("Multiple lockfiles are present. Preflight selects the first supported lockfile in precedence order.");
  }
  return { manager, frozen: selected.length > 0, guidance };
}

export function inspectPlan(root, checks, staticDir = "dist", workflow = CURRENT_WORKFLOW) {
  try {
    const config = readManifest(root, "randseed.fullstack.json");
    const pkg = readManifest(root, "package.json");
    const aliases = config?.frontend;
    const frontend = frontendPath(root, config ?
      aliases?.assetsPath || aliases?.output_dir || aliases?.buildDir || "dist" : staticDir);
    const backend = config ? backendConfig(root, config, workflow) : null;
    const hook = typeof pkg?.scripts?.["build:backend-bundle"] === "string" && Boolean(pkg.scripts["build:backend-bundle"].trim());
    const cargo = Boolean(backend) && ["rust", "native"].includes(backend.runtime) && regularFile(root, "Cargo.toml");
    const { manager, frozen, guidance } = pkg ? packagePlan(root, pkg) : { manager: null, frozen: false, guidance: [] };
    guidance.unshift(backend ? "Full-stack game." : "Static game.");
    if (workflow === LEGACY_WORKFLOW && config?.room !== undefined) {
      guidance.push("Workflow v18 ignores room.allocationPolicy. Update the deployment workflow in Creator to apply the policy.");
    }
    if (!manager && !regularFile(root, `${frontend}/index.html`, "the frontend index.html") && !regularFile(root, "index.html")) {
      throw new InvalidPlan("STATIC_INDEX_MISSING", "Provide index.html in the frontend output directory or game root.");
    }
    if (backend && !hook && pkg?.scripts?.["build:room"]) {
      guidance.push("Preflight uses the workflow's build:backend-bundle hook for backend builds. Verify the declared entrypoint or alias build:room as build:backend-bundle.");
    }
    checks.push({ stage: "config", status: "PASS", code: "CONFIG_VALID", message: guidance.join(" ") });
    return { manager, frozen, frontend, backend, hook, cargo };
  } catch (error) {
    const invalid = error instanceof InvalidPlan;
    checks.push({
      stage: "config",
      status: invalid ? error.status : "UNVERIFIED",
      code: invalid ? error.code : "CONFIG_UNREADABLE",
      message: invalid ? error.message : "Could not read the deployment configuration.",
    });
    return null;
  }
}
