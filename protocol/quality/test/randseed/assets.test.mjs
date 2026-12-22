import { createInventory, readStatistics } from "../../adapter.mjs";
import { fakePages } from "../../kit.mjs";

async function checkFulfillment(assert) {
  const calls = [];
  const wallet = {
    async purchase(request) {
      calls.push(structuredClone(request));
      return { requestId: request.requestId, status: calls.length === 1 ? "PROCESSING" : "POSTED" };
    },
  };
  const game = createInventory(wallet, 40);
  const request = {
    requestId: "7d04c330-532d-4c44-92f8-07e5f426aa70",
    playerId: "seat-a", itemId: "fixture-credit", name: "Fixture Credit", currency: "gcoin", amountAtomic: "250000",
  };
  await game.purchase(request);
  await game.purchase(request);
  assert.deepEqual(calls, [request, request], "Retries keep the exact original purchase request");
  assert.deepEqual(game.balances(), { units: 40, reserved: 0 }, "Payment status alone cannot grant units");

  // The game adapter accepts a local projection of each separate delivery.
  const event = { type: "item_granted", eventId: "fixture-delivery", units: 10 };
  game.grant(event);
  game.grant(event);
  assert.deepEqual(game.balances(), { units: 50, reserved: 0 }, "A delivery counts once by event ID");
  game.grant({ ...event, eventId: "second-delivery", units: 4 });
  game.reserve(5);
  assert.deepEqual(game.balances(), { units: 49, reserved: 5 }, "Separate deliveries and reservations conserve units");
}

async function checkStatistics(assert) {
  const expected = Array.from({ length: 103 }, (_, index) => ({ id: index + 1 }));
  const live = { id: 100, source: "live", rated: false, outcome: "timeout" };
  const archive = { id: 100, source: "archive", rated: true, archivedAtMs: 1_700_000_000_000 };
  // The archive has a sparse overlapping entry. Keep authoritative fields
  // from the live result and fill missing archive metadata in either order.
  const pages = fakePages([...expected.slice(0, 99), live], [archive, ...expected.slice(100)]);
  const found = await readStatistics(pages.list, 3);
  assert.equal(pages.requests.length, 2);
  assert.deepEqual(found.map(record => record.id), expected.map(record => record.id), "Keep every ID and de-duplicate the page boundary");
  const merged = { ...live, archivedAtMs: archive.archivedAtMs };
  assert.deepEqual(found.find(record => record.id === live.id), merged);
  const reversed = fakePages([archive], [live]);
  assert.deepEqual(await readStatistics(reversed.list, 3), [merged], "Arrival order does not change the authoritative record");
}

export default async function assets({ assert, capabilities, skip }) {
  const purchases = capabilities.includes("purchases");
  const statistics = capabilities.includes("statistics");
  if (!purchases && !statistics) return skip();
  if (purchases) await checkFulfillment(assert);
  if (statistics) await checkStatistics(assert);
}
