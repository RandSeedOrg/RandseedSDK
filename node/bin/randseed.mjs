#!/usr/bin/env node
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

const USAGE = "Usage: randseed preflight [--build] [--json]";
const HELP = `${USAGE}
Inspect the current game directory without installing dependencies or running game code.
  --build  Build the committed HEAD of a trusted game in a temporary directory.
  --json   Print a single JSON report.
Exit 0 for verified local checks, 1 for a failed check, or 2 for missing evidence or invalid usage.
`;
const WORKFLOW_VERSION = "19";
const WORKFLOW_PATH = [".github", "workflows", "randseed-deploy.yml"];
const DEFAULT_FRONTEND_DIR = "dist";

function readWorkflow(root) {
  let path = root;
  for (const [index, segment] of WORKFLOW_PATH.entries()) {
    path = join(path, segment);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry) return { missing: true };
    const expected = index === WORKFLOW_PATH.length - 1 ? entry.isFile() : entry.isDirectory();
    if (!expected) return { unsafe: true };
  }

  return { contents: readFileSync(path, "utf8") };
}

function inspectWorkflow(root, checks) {
  const note = (status, code, message) => checks.push({ stage: "workflow", status, code, message });
  let workflow;
  try {
    workflow = readWorkflow(root);
  } catch {
    note("UNVERIFIED", "WORKFLOW_UNREADABLE", "Could not read the deployment workflow.");
    return DEFAULT_FRONTEND_DIR;
  }

  if (workflow.unsafe) {
    note("FAIL", "WORKFLOW_PATH_INVALID", "Use a regular workflow file and directories without symbolic links.");
    return DEFAULT_FRONTEND_DIR;
  }
  if (workflow.missing) {
    note("UNVERIFIED", "WORKFLOW_MISSING", "Add the RandSeed deployment workflow to verify the configured version.");
    return DEFAULT_FRONTEND_DIR;
  }

  const version = /^# randseed-workflow-version: ([0-9]+)[ \t]*\r?$/m.exec(workflow.contents)?.[1];
  if (version !== WORKFLOW_VERSION) {
    note("UNVERIFIED", "WORKFLOW_VERSION_UNSUPPORTED", "This command checks workflow v19. Compare other workflows manually.");
    return DEFAULT_FRONTEND_DIR;
  }

  const staticDir = /'frontend_build_dir=([^'\r\n]+)\\n'/.exec(workflow.contents)?.[1] ?? DEFAULT_FRONTEND_DIR;
  if (!/^[A-Za-z0-9_./-]{1,256}$/.test(staticDir) || staticDir.startsWith("/") || staticDir.includes("..")) {
    note("FAIL", "WORKFLOW_FRONTEND_DIR_INVALID", "Use a safe relative frontend output directory in the v19 workflow.");
    return DEFAULT_FRONTEND_DIR;
  }

  note("PASS", "WORKFLOW_V19", "Found the RandSeed workflow v19 header.");
  return staticDir;
}

function parseArgs(args) {
  const [command, ...options] = args;
  if (command !== "preflight" || new Set(options).size !== options.length) return null;
  if (options.some(option => option !== "--build" && option !== "--json")) return null;
  return { scope: options.includes("--build") ? "build" : "inspect", json: options.includes("--json") };
}

function exitCode(checks) {
  if (checks.some(check => check.status === "FAIL")) return 1;
  return checks.some(check => check.status === "UNVERIFIED") ? 2 : 0;
}

function printReport(report, json) {
  if (json) {
    console.log(JSON.stringify(report));
    return;
  }

  console.log(`RandSeed preflight (${report.scope})`);
  for (const { stage, status, message } of report.checks) {
    console.log(`${status} ${stage} — ${message}`);
  }
}

function main(args) {
  if (args.length === 1 && args[0] === "--help" || args.length === 2 && args[0] === "preflight" && args[1] === "--help") {
    process.stdout.write(HELP);
    return 0;
  }

  const options = parseArgs(args);
  if (!options) {
    console.error(USAGE);
    return 2;
  }

  const report = { scope: options.scope, revision: null, checks: [] };
  inspectWorkflow(process.cwd(), report.checks);
  report.checks.push({
    stage: "config",
    status: "UNVERIFIED",
    code: "CONFIG_CHECK_UNAVAILABLE",
    message: "Game configuration checks are unavailable in this revision.",
  });
  if (options.scope === "build") {
    report.checks.push({
      stage: "frontend",
      status: "UNVERIFIED",
      code: "BUILD_CHECK_UNAVAILABLE",
      message: "Build checks are unavailable in this revision.",
    });
  }
  printReport(report, options.json);
  return exitCode(report.checks);
}

process.exitCode = main(process.argv.slice(2));
