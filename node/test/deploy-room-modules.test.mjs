import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_ROOM_MEMBERSHIP_INDEX_BYTES, hasRoomMembershipBrowserMarker, roomMembershipModulePaths,
} from "../bin/deploy-room-modules.mjs";

const entry = '<script type="module" src="/assets/main.js"></script>';
const header = "X-RandSeed-Room-Membership-V1";
const parse = html => roomMembershipModulePaths(Buffer.from(html));

test("candidates use real local module and preload attributes", () => {
  const result = parse(`<!DOCTYPE html><head>
    <LINK REL='prefetch ModulePreload\tfoo' HREF="./assets/room.mjs">
    <SCRIPT SRC=' /assets/main.js ' TYPE=Module></SCRIPT>
    <link href=assets/main.js rel=modulepreload>
    <script type=module src=assets/room.mjs></script>
    <link href="/assets/vendor-@~.js" rel="modulepreload">
    <link href="//external.test/sdk.js" rel="modulepreload">
    <link href="https://external.test/sdk.js" rel="modulepreload">
    <link href="/cached.js?v=1&mode=2" rel="modulepreload">
    <link href="/sdk.js#hash" rel="modulepreload">
    <link href="sub//sdk.js" rel="modulepreload">
    <link href="sub/./sdk.js" rel="modulepreload">
    <link href="../sdk.js" rel="modulepreload">
    <link href="%2e%2e/sdk.js" rel="modulepreload">
    <link href="sdk.JS" rel="modulepreload">
    <link href="sdk.cjs" rel="modulepreload">
    <link href="${"a".repeat(254)}.js" rel="modulepreload">
    <script src="/legacy.js"></script>
  </head>`);
  assert.deepEqual(result.paths, new Map([
    ["assets/room.mjs", true], ["assets/main.js", true], ["assets/vendor-@~.js", false],
  ]));
});

test("comments, raw text and quoted attributes do not create candidates", () => {
  const result = parse(`<head>
    <!-- <template>${entry}</template> -->
    <title>${entry}</title>
    <style>p::before { content: '<link rel="modulepreload" href="style.js">'; }</style>
    <script>const example = '<link rel="modulepreload" href="script.js">';</script>
    <meta content='<script type="module" src="/attr.js">' data-y='>actual'>
  </head><body>
    <noscript>Enable JavaScript</noscript><svg><path d="M0 0"/></svg>
    <select><option value="a">A</option></select>
    <script src="/ok.js" type="module"></script>
  </body>`);
  assert.deepEqual(result.paths, new Map([["ok.js", true]]));
});

test("known platform rejections keep their reason", () => {
  assert.equal(parse('<link rel="modulepreload" href="/only.js">').reason, "MODULE_ENTRY_MISSING");
  assert.equal(parse(`${entry}<base href="">`).reason, "BASE_HREF_UNSUPPORTED");
  assert.equal(parse(`${entry}<template></template>`).reason, "TEMPLATE_UNSUPPORTED");
  assert.deepEqual(parse(`<base>${entry}`).paths, new Map([["assets/main.js", true]]));
  const chunks = count => Array.from({ length: count }, (_, i) => `<link rel=modulepreload href="/${i}.js">`).join("");
  assert.equal(parse(entry + chunks(31) + entry).paths.size, 32);
  assert.equal(parse(entry + chunks(32)).reason, "MODULE_LIMIT_EXCEEDED");
  assert.equal(parse(entry.padEnd(MAX_ROOM_MEMBERSHIP_INDEX_BYTES, " ")).paths.size, 1);
  assert.equal(parse(entry.padEnd(MAX_ROOM_MEMBERSHIP_INDEX_BYTES + 1, " ")).reason, "INDEX_TOO_LARGE");
  assert.equal(roomMembershipModulePaths(Buffer.from([0xff])).reason, "INDEX_INVALID_UTF8");
});

test("unsupported markup leaves uncertain evidence", () => {
  for (const html of [
    `${entry}<script type=module src="`,
    `${entry}<!-->`,
    `${entry}<script><!-- <script></script></script>`,
    `<svg>${entry}</svg>`,
    `<noscript>${entry}</noscript>`,
    `${entry}<script type=m&#111;dule src=/room.js></script>`,
    `${entry}<script type=module src=/r&#111;om.js></script>`,
    '<script type=module type=text/javascript src=/room.js></script>',
  ]) {
    assert.equal(parse(html).reason, "HTML_UNCERTAIN", html);
  }
});

test("transport evidence uses the Worker byte check throughout eligible JavaScript", () => {
  for (const symbol of ['"', "'", "`"]) {
    assert.equal(hasRoomMembershipBrowserMarker(Buffer.from(`const header = ${symbol}${header}${symbol};`)), true);
  }
  for (const value of [header, `"${header}'`, `'${header}0'`, `'${header.toLowerCase()}'`]) {
    assert.equal(hasRoomMembershipBrowserMarker(Buffer.from(value)), false);
  }
  const tail = Buffer.from(`"${header}"`);
  const large = Buffer.concat([Buffer.alloc(16 * 1024 * 1024 - tail.length), tail]);
  assert.equal(hasRoomMembershipBrowserMarker(large), true);
});
