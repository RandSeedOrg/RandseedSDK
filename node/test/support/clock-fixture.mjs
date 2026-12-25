import { readFileSync } from "node:fs";
import { join } from "node:path";

const DRIVER = readFileSync(new URL("./clock-driver.mjs", import.meta.url), "utf8");
const COMBINED_SCENARIO = `
import guardClock from "./guard-clock.mjs";
import authorityClock from "./authority-clock.mjs";

export default async function clock(context) {
  await guardClock(context);
  await authorityClock(context);
}
`;

function executionMarker(game) {
  const path = JSON.stringify(join(game, "clock-driver-ran"));
  return 'import { writeFileSync } from "node:fs";\n' + `writeFileSync(${path}, "1");\n`;
}

export function saveClockFixture(game, saveGame, { roomSource, scenario, guard, settings }) {
  const write = (path, content) => saveGame(game, path, content);
  const capabilities = ["room", "authoritativeClock"];
  if (guard) capabilities.push("guardV2");
  write("build/server.mjs", roomSource);
  write("randseed.quality.json", JSON.stringify({
    version: 1, capabilities, scenarios: ["clock"], room: { players: ["seat-test"] },
  }));
  write("test/randseed/bind-clock-driver.mjs", DRIVER);
  write("test/randseed/clock-settings.mjs", `export default ${JSON.stringify(settings)};\n`);
  if (guard) {
    write("test/randseed/guard-clock.mjs", guard.scenario);
    write("test/randseed/bind-guard-driver.mjs", guard.driver);
    write("test/randseed/authority-clock.mjs", scenario);
    write("test/randseed/clock.test.mjs", COMBINED_SCENARIO);
    return;
  }
  if (settings.skip) {
    write("test/randseed/clock.test.mjs", "export default ({ skip }) => skip();");
    return;
  }
  write("test/randseed/clock.test.mjs", (settings.markRun ? executionMarker(game) : "") + scenario);
}
