# RandSeed C++ Room Host SDK

**To be supported.** This guide documents the C++ reference implementation and
existing integrations. For a new game server, use [Node.js/TypeScript](../node/README.md)
or [Rust](../rust/randseed-game-sdk/README.md).

This C++20 SDK implements the game-container side of the
[Room Host v1 protocol](../protocol/room-host-v1.md). It provides a game
callback interface, arbitrary JSON state and payloads, a bounded HTTP host for
all v1 lifecycle routes, and deterministic `ChaCha20Rng` / `derive_seed` (plus
legacy `Mulberry32`) generators.

## Requirements and dependencies

- CMake 3.20 or newer
- A C++20 compiler
- Network access on the first CMake configure

CMake FetchContent downloads the pinned dependencies:

- [nlohmann/json](https://github.com/nlohmann/json), `v3.11.3`
- [cpp-httplib](https://github.com/yhirose/cpp-httplib), `v0.18.6`

Build the SDK, counter example, and tests from this directory:

```sh
cmake -S . -B build
cmake --build build --parallel
ctest --test-dir build --output-on-failure
```

The contract test reads the shared fixture at
`../protocol/fixtures/room-host-v1.json`. Result Unit tests also read
`../protocol/fixtures/game-result-event-v1.json`.

## Run the counter host

```sh
./build/room_counter
```

The example listens on `0.0.0.0:8080` by default. An optional first argument
selects another port. The host exposes `GET /manifest`, `GET /health`, and
`POST /init`, `/tick`, `/onPlayerJoin`, `/onPlayerLeave`, `/isGameOver`, and
`/onCommand`.

## Implement a game

Derive from `randseed::Game` and implement its manifest and lifecycle
callbacks. `randseed::Json` is `nlohmann::json`, so state, carryover, options,
input data, commands, summaries, and broadcasts can contain any JSON value.
The host validates protocol fields before callbacks run. Callback failures
return a generic sanitized HTTP 500 response; request validation failures
return HTTP 400. The request-body limit is fixed at 1 MiB; larger requests
receive HTTP 413. `matchSeq` must be a positive safe integer, and `tick` and
input `timestamp` values must be non-negative safe integers.

```cpp
#include <randseed/room_host.hpp>

class MyGame final : public randseed::Game {
public:
    randseed::GameManifest manifest() const override;
    randseed::InitResult init(const randseed::MatchConfig& config) const override;
    randseed::TickResult tick(
        const randseed::TickContext& context,
        const randseed::Json& state) const override;
    randseed::PlayerEventResult on_player_join(
        std::string_view player_id,
        const randseed::Json& state) const override;
    randseed::PlayerEventResult on_player_leave(
        std::string_view player_id,
        const randseed::Json& state) const override;
    randseed::GameOverResult is_game_over(
        const randseed::Json& state) const override;
    randseed::CommandResult on_command(
        const randseed::Json& command,
        const randseed::Json& state) const override;
};
```

Keep authoritative logic deterministic: derive each result from the supplied
state and request context, and do not rely on wall-clock time, process-global
match state, operating-system randomness, or unrecorded network calls.
Callbacks may be invoked concurrently, so game implementations should be
thread-safe and should not mutate shared authoritative state. The `Game`
instance is non-owning and must outlive its `RoomHost`.

## Result Units

Declare versioned result-unit types and metric definitions in
`GameManifest::result_definition`. Each lifecycle result type has an optional
`result_units` vector. The host validates emitted events against the published
definition, including unit type, metric scope, and metric applicability.
Result events support participant and team outcomes, ranks, direct metrics,
and append-only `replace` or `retract` corrections.

```cpp
randseed::GameResultDefinition definition{
    .version = "results-v1",
    .unit_types = {"round"},
    .metrics = {{
        .id = "handsWon",
        .scope = randseed::ResultMetricScope::Participant,
        .unit = "hands",
        .unit_types = {"round"},
        .aggregation = {.type = "sum", .ratio = std::nullopt}}}};

randseed::GameManifest manifest{
    .title = "My game",
    .version = "1.0.0",
    .min_players = 1,
    .max_players = 4,
    .tick_rate_hz = 5.0,
    .persistent_table = false,
    .options_schema = std::nullopt,
    .result_definition = definition};

randseed::GameResultEvent event{
    .schema_version = 1,
    .event_id = "result-event-001",
    .match_id = "match-001",
    .unit_id = "round-001",
    .unit_type = "round",
    .rules_version = "rules-3",
    .definition_version = definition.version,
    .occurred_at = std::nullopt,
    .participants = {{
        .player_id = "player-a",
        .team_id = std::nullopt,
        .outcome = randseed::ResultOutcome::Win,
        .rank = 1,
        .metrics = {{"handsWon", 1.0}}},
    .teams = std::nullopt,
    .correction = std::nullopt};

randseed::InitResult result{
    .state = randseed::Json::object(),
    .broadcasts = std::nullopt,
    .result_units = std::vector<randseed::GameResultEvent>{event}};
```

In `GameManifest`, configure integer limits satisfying
`1 <= min_players <= max_players <= 100`. `min_players` is the minimum number
of assigned players required before the RandSeed platform can start a match.
It must be at least `1`; zero-player starts are unsupported. `max_players` is
the room's seat-capacity limit, not a lobby fill target. For example,
`min_players: 2, max_players: 4` may start with two assigned players and leave
two seats open. Set both values to the same number when the game needs an exact
roster size. After startup, additional seats are admitted only while the game
reports `joinable = true` and the roster remains below `max_players`.

`randseed::ChaCha20Rng` and `randseed::derive_seed` provide cross-language
20-round ChaCha20 randomness seeded from the host-injected 256-bit VRF root seed
(`options["randomSeed"]`), with validated JSON-safe `randseed::ChaCha20State`
cursor snapshots (`rng.state()` / `ChaCha20Rng::from_state()`).
`randseed::Mulberry32` accepts a legacy numeric seed (`options["seed"]`), applies
JavaScript-compatible `ToInt32` conversion, and exposes `next_u32()` and
`next_float()`.
