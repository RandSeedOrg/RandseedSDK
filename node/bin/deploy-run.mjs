import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { peerFix } from "./deploy-peer.mjs";

const BUILD_NODE_MAJORS = new Set(["22", "24"]);
const PROCESS_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const TEMP_PREFIX = "randseed-preflight-";
const MAX_LOCK_EXAMPLES = 3;
const NPM_LOCK_SIGNATURE = /(?:`npm ci`|npm ci) can only install packages when your package\.json and package-lock\.json/i;
const PACKAGE_SEGMENT = "[a-z0-9][a-z0-9._-]{0,63}";
const PACKAGE_NAME = `(?:@${PACKAGE_SEGMENT}/)?${PACKAGE_SEGMENT}`;
const VERSION = "[~^=]?[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}(?:-[a-zA-Z0-9.-]{1,24})?";
const PACKAGE_RELEASE = `(${PACKAGE_NAME})@(${VERSION})`;
const LOCK_MISSING = new RegExp(`^Missing: ${PACKAGE_RELEASE} from lock file$`);
const LOCK_INVALID = new RegExp(`^Invalid: lock file['’]s ${PACKAGE_RELEASE} does not satisfy ${PACKAGE_RELEASE}$`);
const SDK_PACKAGE = "@randseed/game-sdk";

function addCheck(checks, stage, status, code, message) {
  checks.push({ stage, status, code, message });
}

function run(cwd, env, command, args, stdout = "pipe") {
  return spawnSync(command, args, {
    cwd, env, encoding: "utf8", timeout: PROCESS_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES,
    killSignal: "SIGKILL",
    stdio: ["ignore", stdout, "pipe"],
  });
}

function revisionAt(root, env) {
  const result = run(root, env, "git", ["rev-parse", "--show-prefix", "--verify", "HEAD^{commit}"]);
  if (result.status !== 0) return null;
  return /^\n([a-f0-9]{40}|[a-f0-9]{64})\n$/.exec(result.stdout)?.[1] ?? null;
}

function exportRevision(root, source, archive, revision, env) {
  const output = openSync(archive, "wx");
  try {
    if (run(root, env, "git", ["archive", "--format=tar", revision], output).status !== 0) return false;
  } finally {
    closeSync(output);
  }

  // Keep nested artifact files available for validation while skipping a root install.
  return run(source, env, "tar", ["--extract", "--file", archive, "--anchored", "--exclude=node_modules"]).status === 0;
}

export function withSnapshot(root, report, visit) {
  const runtime = `Node.js ${process.versions.node} on ${process.platform}`;
  if (process.platform !== "linux" || !BUILD_NODE_MAJORS.has(process.versions.node.split(".")[0])) {
    addCheck(report.checks, "config", "UNVERIFIED", "BUILD_ENVIRONMENT_UNSUPPORTED",
      `Detected ${runtime}. Run local build preflight on Linux with Node.js 22 or 24.`);
    return;
  }

  const env = { PATH: process.env.PATH, GIT_OPTIONAL_LOCKS: "0" };
  const revision = revisionAt(root, env);
  if (!revision) {
    addCheck(report.checks, "config", "UNVERIFIED", "GIT_REVISION_UNAVAILABLE",
      `Detected ${runtime}. Install Git and run from the root of a game repository with a committed HEAD.`);
    return;
  }
  report.revision = revision;

  let temporary;
  let source;
  let exported = false;
  try {
    temporary = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
    source = join(temporary, "source");
    mkdirSync(source);
    exported = exportRevision(root, source, join(temporary, "source.tar"), revision, env);
  } catch {
    // Report a stable diagnostic without paths, environment, or subprocess output.
  }

  try {
    if (exported) {
      addCheck(report.checks, "config", "PASS", "GIT_SNAPSHOT_EXPORTED",
        `Exported committed HEAD on ${runtime}. Uncommitted files are excluded. Match the Node.js build toolchain in your deployment workflow.`);
      return visit(source);
    }
    addCheck(report.checks, "config", "UNVERIFIED", "GIT_EXPORT_UNAVAILABLE",
      `Detected ${runtime}. Check that Git and tar are available and the temporary filesystem is writable.`);
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}

function buildEnvironment(home, plan) {
  const env = {
    HOME: home,
    TMPDIR: home,
    PATH: process.env.PATH,
    CI: "true",
    GIT_TERMINAL_PROMPT: "0",
    VITE_RANDSEED_GAME_ID: "local-game",
    BUILD_DIR: plan.frontend,
  };

  for (const name of ["NPM_CONFIG_CACHE", "COREPACK_HOME", "RUSTUP_HOME"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  if (plan.cargo && !env.RUSTUP_HOME && process.env.HOME) env.RUSTUP_HOME = join(process.env.HOME, ".rustup");
  if (plan.backend) {
    env.BACKEND_RUNTIME = plan.backend.runtime;
    env.BACKEND_ENTRYPOINT = plan.backend.entrypoint;
    env.BACKEND_PORT = String(plan.backend.port);
  }
  return env;
}

function lockDetails(lines, label, pattern, format) {
  const entries = lines.filter(line => line.startsWith(label));
  const examples = [];
  for (const line of entries) {
    const match = pattern.exec(line);
    if (match) examples.push(format(match));
    if (examples.length === MAX_LOCK_EXAMPLES) break;
  }
  const sample = examples.length ? ` (e.g. ${examples.join(", ")})` : "";
  return `${entries.length} ${label.slice(0, -1)}${sample}`;
}

function npmLockFailure(output) {
  // Match the workflow's lockfile diagnosis, then report only allowlisted fields.
  const lines = output.split(/\r?\n/).flatMap(line => {
    const match = /^npm (?:error|ERR!) +(.+)$/.exec(line);
    return match ? [match[1]] : [];
  });
  const sdkMismatches = lines.map(line => LOCK_INVALID.exec(line))
    .filter(match => match?.[1] === SDK_PACKAGE && match[3] === SDK_PACKAGE);
  const sdkMismatch = sdkMismatches.length === 1 ? sdkMismatches[0] : null;
  if (!sdkMismatch && !lines.some(line => NPM_LOCK_SIGNATURE.test(line))) return null;

  const code = sdkMismatch ? "NPM_SDK_VERSION_MISMATCH" : "NPM_LOCKFILE_OUT_OF_SYNC";
  const missing = lockDetails(lines, "Missing:", LOCK_MISSING, ([, name, version]) => `${name}@${version}`);
  const invalid = lockDetails(lines, "Invalid:", LOCK_INVALID,
    ([, name, version, expected, required]) => `${name}@${version} instead of ${expected}@${required}`);
  return {
    kind: "error",
    code,
    file: "package-lock.json",
    ...(sdkMismatch && { field: SDK_PACKAGE, current: sdkMismatch[2], required: sdkMismatch[4] }),
    reason: `npm ci reported ${missing} and ${invalid} lockfile entries.`,
    action: "Use a clean checkout without node_modules and the same Node.js and npm versions as deployment. "
      + "Keep the existing lockfile and run npm install --package-lock-only --ignore-scripts. "
      + "Review the diff, verify npm ci succeeds, and commit package-lock.json and any changed package.json.",
  };
}

function buildStep(root, env, checks, stage, command, args, fixes = []) {
  const result = run(root, env, command, args);
  if (result.status === 0) {
    addCheck(checks, stage, "PASS", "COMMAND_SUCCEEDED", "The build command completed successfully.");
    return true;
  }

  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const lockFailure = stage === "install" && command === "npm" && args[0] === "ci" ? npmLockFailure(output) : null;
  if (result.error || result.signal || /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|ETIMEDOUT|E401|E403)\b/.test(output)) {
    addCheck(checks, stage, "UNVERIFIED", "COMMAND_UNAVAILABLE",
      "Check tool availability, registry access, and local resource limits.");
  } else if (stage === "install" && command === "npm" && /\bERESOLVE\b/.test(output)) {
    addCheck(checks, stage, "FAIL", "NPM_PEER_CONFLICT",
      "npm reported a peer dependency conflict (ERESOLVE).");
    fixes.push(peerFix(root, output));
  } else if (lockFailure) {
    const message = lockFailure.code === "NPM_SDK_VERSION_MISMATCH"
      ? "npm ci found a locked @randseed/game-sdk version that differs from its resolved version."
      : "npm ci found that package-lock.json is out of sync with package.json.";
    addCheck(checks, stage, "FAIL", lockFailure.code, message);
    fixes.push(lockFailure);
  } else {
    addCheck(checks, stage, "FAIL", "COMMAND_FAILED",
      "Run the selected workflow command in a trusted checkout to investigate its error.");
  }
  return false;
}

function frontendBuild(root, env, plan, checks, fixes) {
  const installArgs = [plan.manager === "npm" && plan.frozen ? "ci" : "install"];
  if (plan.manager !== "npm") installArgs.push("--frozen-lockfile");
  const buildArgs = plan.manager === "yarn" ? ["build"] : ["run", "build"];
  const command = plan.manager === "npm" ? "npm" : "corepack";
  const prefix = plan.manager === "npm" ? [] : [plan.manager];
  return buildStep(root, env, checks, "install", command, [...prefix, ...installArgs], fixes)
    && buildStep(root, env, checks, "frontend", command, [...prefix, ...buildArgs]);
}

function backendBuild(root, env, plan, checks) {
  if (plan.hook) return buildStep(root, env, checks, "backend", "npm", ["run", "build:backend-bundle"]);
  if (plan.cargo && ["rust", "native"].includes(plan.backend.runtime)) {
    return buildStep(root, env, checks, "backend", "cargo",
      ["build", "--release", "--bin", basename(plan.backend.entrypoint)]);
  }
  return true;
}

export function runBuild(root, plan, checks, step, fixes = []) {
  if (step === "frontend" && !plan.manager || step === "backend" && !plan.backend) return true;

  let home;
  try {
    home = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
    const env = buildEnvironment(home, plan);
    return step === "frontend" ? frontendBuild(root, env, plan, checks, fixes) : backendBuild(root, env, plan, checks);
  } catch {
    addCheck(checks, step, "UNVERIFIED", "BUILD_WORKSPACE_UNAVAILABLE",
      "Check that the temporary filesystem is writable and retry the build preflight.");
    return false;
  } finally {
    if (home) rmSync(home, { recursive: true, force: true });
  }
}
