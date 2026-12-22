import {
  MAX_ROOM_MEMBERSHIP_INDEX_BYTES, hasRoomMembershipBrowserMarker, roomMembershipModulePaths,
} from "./deploy-room-modules.mjs";

const REASONS = {
  INDEX_TOO_LARGE: ["The projected Open Room index.html exceeds 256 KiB.",
    "Move embedded data and scripts into separate assets, then rebuild."],
  INDEX_INVALID_UTF8: ["The Open Room index.html is not valid UTF-8.",
    "Export the production index.html as UTF-8, then rebuild."],
  BASE_HREF_UNSUPPORTED: ["The Open Room index.html contains a base href.",
    "Configure the bundler to emit local root-relative or relative module paths without a base href."],
  TEMPLATE_UNSUPPORTED: ["The Open Room index.html contains a template element.",
    "Use the production document itself as the application bootstrap and rebuild without template elements there."],
  MODULE_LIMIT_EXCEEDED: ["The Open Room index.html lists more than 32 distinct eligible modules.",
    "Adjust static chunk splitting to keep the entry and direct modulepreload set within the deployment limit."],
  MODULE_ENTRY_MISSING: ["The final Open Room artifact lacks a referenced local module entry.",
    "Build and include the real browser entry as a script with type=module and a local .js or .mjs src."],
  TRANSPORT_MISSING: ["No eligible Open Room entry or directly preloaded module contains the Room membership transport.",
    "Confirm the pinned browser SDK supports membership, then build the official RoomClient into a real entry or directly preloaded module."],
  HTML_UNCERTAIN: ["The CLI could not reliably examine the Open Room index.html markup.",
    "Inspect the built entry and modulepreload references or rebuild with ordinary HTML markup, then rerun preflight."],
  ARTIFACT_UNAVAILABLE: ["The final Open Room artifact could not be read consistently.",
    "Rebuild from the committed revision and rerun preflight on regular local artifacts."],
};

function failure(reason) {
  const [message, action] = REASONS[reason];
  const uncertain = reason === "HTML_UNCERTAIN" || reason === "ARTIFACT_UNAVAILABLE";
  return {
    code: uncertain ? "ROOM_MEMBERSHIP_TRANSPORT_UNVERIFIED" : "ROOM_MEMBERSHIP_TRANSPORT_REQUIRED",
    status: uncertain ? "UNVERIFIED" : "FAIL", message, action,
  };
}

export function inspectRoomMembership(files, read, indexMetadataBytes, maxScriptBytes) {
  const index = read("index.html", MAX_ROOM_MEMBERSHIP_INDEX_BYTES - indexMetadataBytes);
  if (!index) return failure("ARTIFACT_UNAVAILABLE");
  if (index.oversize) return failure("INDEX_TOO_LARGE");
  const { paths, reason } = roomMembershipModulePaths(index.bytes);
  if (reason) return failure(reason);
  if (![...paths].some(([path, entry]) => entry && files.has(path))) return failure("MODULE_ENTRY_MISSING");
  for (const path of paths.keys()) {
    const script = read(path, maxScriptBytes);
    if (script?.bytes && hasRoomMembershipBrowserMarker(script.bytes)) {
      return {
        code: "ROOM_MEMBERSHIP_TRANSPORT_READY", status: "PASS",
        message: "Open Room membership transport is present in an eligible local browser module. Hosted upload and Preview are unverified.",
      };
    }
  }
  return failure("TRANSPORT_MISSING");
}

export function unreadableRoomMembership() {
  return failure("ARTIFACT_UNAVAILABLE");
}
