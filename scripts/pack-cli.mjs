import { execFileSync } from "node:child_process";
import {
  chmodSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const ARCHIVE = "randseed-cli.tgz";
const BIN = [
  "deploy-artifacts", "deploy-fixes", "deploy-peer", "deploy-plan", "deploy-room-membership", "deploy-room-modules", "deploy-run",
  "quality-authoritative-clock", "quality-cargo", "quality-gameplay", "quality-guard-v2", "quality-guidance",
  "quality-plan", "quality-profile-source", "quality-review-source", "quality-room-source",
  "quality-action-coverage", "quality-data-recovery", "quality-play-base", "quality-payment-source",
  "quality-payment-binding", "quality-payment-driver", "quality-payment-evidence", "quality-payment-grant", "quality-guarded-source", "quality-history-source", "quality-result-source",
  "quality-write-gate",
  "quality-room-connection", "quality-room-lifecycle", "quality-room-worker", "quality-room", "quality-run", "quality-sdk",
  "quality-lobby-entry",
  "quality-scenario-files", "quality-scenario-source", "quality-shell-bindings", "quality-shell-origin", "quality-source-links", "quality-source", "quality-worker",
  "randseed", "report-findings", "report-guidance", "room-check",
].map(name => `node/bin/${name}.mjs`);
const DIST = [
  "contract-validation", "errors", "gameplay-mode", "lobby-entry", "prng", "protocol-identifiers", "result-units",
  "room-authority", "validators",
].map(name => `node/dist/${name}.js`);
const REGULAR_MODE = 0o644;
const COMMAND_MODE = 0o755;
const EXECUTABLE = "node/bin/randseed.mjs";

function destination(args) {
  const [output] = args;
  if (args.length !== 1 || !isAbsolute(output) || !lstatSync(output, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Provide an existing absolute output directory.");
  }
  const root = realpathSync(output);
  const fromSource = relative(ROOT, root);
  if (fromSource !== ".." && !fromSource.startsWith("../") && !isAbsolute(fromSource)) {
    throw new Error("The output directory must be outside the SDK checkout.");
  }
  if (readdirSync(root).length) throw new Error("The output directory must be empty.");
  return root;
}

function regularSource(path) {
  const source = join(ROOT, path);
  if (!lstatSync(source, { throwIfNoEntry: false })?.isFile() || realpathSync(source) !== source) {
    throw new Error(`Missing or unsafe package input ${path}. Build the SDK before packing.`);
  }
  return source;
}

function copy(root, path, target = path) {
  const output = join(root, target);
  mkdirSync(dirname(output), { recursive: true });
  copyFileSync(regularSource(path), output, constants.COPYFILE_EXCL);
  chmodSync(output, target === EXECUTABLE ? COMMAND_MODE : REGULAR_MODE);
}

function stage(root) {
  const commit = execFileSync("git", ["rev-parse", "--verify", "HEAD^{commit}"],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("Could not identify the SDK source commit.");
  const manifest = JSON.parse(readFileSync(regularSource("cli/package.json"), "utf8"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ ...manifest, randseedSourceCommit: commit }, null, 2) + "\n");
  copy(root, "cli/README.md", "README.md");
  copy(root, "LICENSE");
  for (const path of [...BIN, ...DIST]) copy(root, path);
}

try {
  const output = destination(process.argv.slice(2));
  const staged = mkdtempSync(join(tmpdir(), "randseed-cli-package-"));
  try {
    stage(staged);
    const filename = JSON.parse(execFileSync("npm", ["pack", "--ignore-scripts", "--json"],
      { cwd: staged, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }))[0]?.filename;
    if (typeof filename !== "string" || !/^randseed-cli-[\w.-]+\.tgz$/.test(filename)) {
      throw new Error("npm did not return the expected archive name.");
    }
    copyFileSync(join(staged, filename), join(output, ARCHIVE), constants.COPYFILE_EXCL);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
} catch (error) {
  process.stderr.write(`Cannot pack @randseed/cli. ${error.message}\n`);
  process.exitCode = 1;
}
