import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { matchesSourceGate } from "./report-findings.mjs";

const WORKFLOW = ".github/workflows/randseed-deploy.yml";
const MANIFEST = "randseed.fullstack.json";
const PACKAGE = "package.json";
const NPM_LOCK = "package-lock.json";
const LOCKFILES = ["pnpm-lock.yaml", "yarn.lock", NPM_LOCK, "bun.lock", "bun.lockb"];

// These descriptions never include raw check messages or project file contents.
const CONFIG_FIXES = {
  WORKFLOW_MISSING: [WORKFLOW, undefined, "Add the deployment workflow v19 from the Creator Portal."],
  WORKFLOW_VERSION_UNSUPPORTED: [WORKFLOW, undefined, "Compare the current workflow with the Creator Portal version before using v19 preflight results."],
  BUILD_SCRIPT_MISSING: [PACKAGE, "scripts.build", "Set the script to build the browser output for deployment."],
  FRONTEND_PATH_INVALID: [MANIFEST, "frontend", "Declare a regular output directory relative to the game root."],
  STATIC_INDEX_MISSING: ["index.html", undefined, "Provide a root index.html or an index.html in the configured frontend output directory."],
  FRONTEND_INDEX_MISSING: ["index.html", undefined, "Make the build write index.html at the root of the configured frontend output directory."],
  INDEX_HTML_HEAD_REQUIRED: ["index.html", undefined, "Add a head element to the HTML source used by the deployment build."],
  INDEX_HTML_RESERVED_META: ["index.html", undefined, "Remove the randseed-game-id meta tag from the HTML source used by the deployment build."],
  BACKEND_RUNTIME_INVALID: [MANIFEST, "backend.runtime", "Choose a fixed runtime supported by workflow v19 and remove any Dockerfile setting."],
  BACKEND_ENTRYPOINT_INVALID: [MANIFEST, "backend.entrypoint", "Declare the backend entrypoint as a safe relative path to a regular file."],
  BACKEND_PORT_INVALID: [MANIFEST, "backend.port", "Set backend.port to the number 8080.", "8080"],
  PACKAGE_ENTRYPOINT_MISSING: [MANIFEST, "backend.entrypoint", "Make the backend build produce the entrypoint declared here."],
  CUSTOM_PACKAGE_UNSUPPORTED: [PACKAGE, "scripts", "Verify custom backend packaging in the deployment workflow."],
};

function regularFile(path) {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

function hasRoomBuild(root) {
  const path = join(root, PACKAGE);
  if (!regularFile(path)) return false;
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return false;
    const script = JSON.parse(readFileSync(fd, "utf8"))?.scripts?.["build:room"];
    return typeof script === "string" && Boolean(script.trim());
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function npmLockFix(hasPeerConflict) {
  return {
    kind: hasPeerConflict ? "error" : "warning",
    code: hasPeerConflict ? "NPM_LOCKFILE_REFRESH" : "NPM_LOCKFILE_MISSING",
    file: NPM_LOCK,
    reason: hasPeerConflict
      ? "The npm lockfile needs to reflect the resolved dependency declarations."
      : "Workflow v19 uses npm install when no supported lockfile is present.",
    action: "After resolving dependency conflicts, run npm install to generate or update package-lock.json and include it in the commit.",
  };
}

function lockFixes(root, plan, checks) {
  if (!plan?.manager) return [];
  const fixes = [];
  const locks = LOCKFILES.filter(name => regularFile(join(root, name)));
  if (plan.manager === "npm") {
    const peerConflict = checks.some(check => check.code === "NPM_PEER_CONFLICT" && check.status === "FAIL");
    if (peerConflict || !plan.frozen) fixes.push(npmLockFix(peerConflict));
  }
  if (locks.length > 1) {
    const selected = LOCKFILES.find(name => locks.includes(name) && !name.startsWith("bun."));
    fixes.push({
      kind: "warning",
      code: "MIXED_LOCKFILES",
      file: selected ?? NPM_LOCK,
      current: locks.join(", "),
      reason: selected
        ? "Workflow v19 selects this lockfile ahead of the other lockfiles."
        : "Workflow v19 ignores Bun lockfiles and falls back to npm install.",
      action: "Confirm which package manager the project uses for deployment. Remove obsolete lockfiles after verifying they are unused.",
    });
  }
  return fixes;
}

function backendHookFix(root, plan, checks) {
  if (!plan?.backend || plan.hook) return undefined;
  if (checks.some(check => check.code === "PACKAGE_ARCHIVE_READY" && check.status === "PASS")) return undefined;
  if (!hasRoomBuild(root)) return undefined;
  const missing = checks.some(check => check.code === "PACKAGE_ENTRYPOINT_MISSING" && check.status === "FAIL");
  return {
    kind: missing ? "error" : "warning",
    code: missing ? "PACKAGE_ENTRYPOINT_MISSING" : "BACKEND_BUNDLE_HOOK_MISSING",
    file: PACKAGE,
    field: 'scripts["build:backend-bundle"]',
    current: "No backend build hook",
    suggested: "npm run build:room",
    reason: missing
      ? "Packaging could not find the backend entrypoint. Workflow v19 never invokes build:room automatically."
      : "Workflow v19 never invokes build:room automatically. Packaging has yet to confirm the backend entrypoint.",
    action: "Add the suggested alias if build:room produces the declared entrypoint.",
  };
}

function checkFix(check) {
  if (check.status !== "FAIL" && check.status !== "UNVERIFIED") return undefined;
  if (check.code === "PREREQUISITE_UNAVAILABLE" || check.code === "NPM_PEER_CONFLICT") return undefined;
  // The Observation source scan supplies fixes at the RoomClient location.
  if (check.code === "ROOM_OBSERVATION_TARGET_UNVERIFIED" || check.code === "ROOM_OBSERVATION_TARGET_MISMATCH") return undefined;
  const kind = check.status === "FAIL" ? "error" : "warning";
  if (!Object.hasOwn(CONFIG_FIXES, check.code)) {
    return {
      kind, code: "REVIEW_CHECK", file: WORKFLOW,
      reason: "Preflight could not identify a specific change.",
      action: "Review the reported check and verify the corresponding workflow step in a trusted checkout.",
    };
  }
  const [file, field, action, required] = CONFIG_FIXES[check.code];
  return {
    kind, code: check.code, file, ...(field && { field }), ...(required && { required }),
    reason: kind === "error" ? "Preflight confirmed a problem at this step." : "Preflight could not verify this step.",
    action,
  };
}

export function configFixes(root, plan, checks, reportedFixes = []) {
  const fixes = lockFixes(root, plan, checks);
  const hook = backendHookFix(root, plan, checks);
  if (hook) fixes.push(hook);
  for (const check of checks) {
    if (hook?.code === check.code || reportedFixes.some(fix => fix.code === check.code
      || matchesSourceGate(check, fix))) continue;
    const fix = checkFix(check);
    if (fix && !fixes.some(existing => existing.code === fix.code && existing.kind === fix.kind)) fixes.push(fix);
  }
  return fixes;
}
