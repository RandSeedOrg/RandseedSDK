# RandSeed .NET Game Server SDK

**To be supported.** This guide documents the .NET/C# reference implementation
and existing integrations. For a new game server, use [Node.js/TypeScript](../node/README.md)
or [Rust](../rust/randseed-game-sdk/README.md).

The .NET 8 SDK hosts a game-server implementation over the RandSeed room-host
HTTP/JSON protocol. It uses only .NET and ASP.NET Core framework libraries.

## Run the counter example

From this directory:

```sh
dotnet run --project examples/CounterServer
```

The example listens on `0.0.0.0:8080` and exposes the protocol endpoints:

- `GET /manifest`, `GET /health`
- `POST /init`, `POST /tick`
- `POST /onPlayerJoin`, `POST /onPlayerLeave`
- `POST /isGameOver`, `POST /onCommand`

The host enforces the protocol's 1 MiB JSON request-body limit and returns
`413` when it is exceeded. Configure a different HTTP URL through
`GameServerHostOptions`. Callback and server exceptions produce a sanitized
`500` response.

## Implement a game

Reference `src/Randseed.GameServerSdk/Randseed.GameServerSdk.csproj` and
implement `IGameServer`. The protocol DTOs use camelCase JSON names. State,
options, carryover, summaries, command data, and broadcasts use `JsonElement`
so game data can be any JSON value without imposing a game-specific schema.
`GameJson.ToElement(value)` creates JSON values with camelCase object fields.

```csharp
using Randseed.GameServerSdk;

var app = GameServerHost.Create(new MyGameServer(), "my-game");
await app.RunAsync();
```

`GameServerHost.Create` listens on port 8080 by default. Supply
`GameServerHostOptions` to override the URL. The host
validates manifests, match configuration, ticks, lifecycle events, commands,
and callback results before returning protocol responses.

In `GameManifest`, configure integer limits satisfying
`1 <= MinPlayers <= MaxPlayers <= 100`. `MinPlayers` is the minimum number of
assigned players required before the RandSeed platform can start a match.
Zero-player starts are unsupported; a solo game uses `MinPlayers: 1`.
`MaxPlayers` must be at least `MinPlayers` and is the room's seat-capacity
limit, not a lobby fill target. For
example, `MinPlayers: 2, MaxPlayers: 4`
may start with two assigned players and leave two seats open. Set both values
to the same number when the game requires an exact roster size. After startup,
additional seats are admitted only while the game reports `joinable: true` and
the roster remains below `MaxPlayers`.

## Result Units

Declare a versioned `GameResultDefinition` on `GameManifest` and return
`GameResultEvent` objects in `ResultUnits` from any lifecycle callback. A match
may contain multiple round, lap, stage, or match units; this contract does not
require a unique winner or generic score. The event, metric, correction, and
limit contract is language-independent; see the [Result Unit protocol](../protocol/room-host-v1.md#result-units-and-metrics)
and [shared fixture](../protocol/fixtures/game-result-event-v1.json).

The .NET host validates declaration shape and response event limits. It does
not authenticate the source, persist an outbox, deliver results, check the
active room roster, or authorize queries; those remain trusted platform-host
responsibilities. Use stable event IDs across retries and append-only
correction events. `ResultUnitValidator.ValidateDefinition`,
`ValidateEvent`, and `ValidateEvents` are also available for game-side
validation against a declared result definition.

Use the supplied state and tick context as the authoritative inputs to game
callbacks. Avoid process-global match state, wall-clock simulation, or
unrecorded external inputs. `ChaCha20Rng` (`FromHex`, `FromDerived`, `DeriveSeed`,
and `ChaCha20State` cursor snapshots) implements cross-language 20-round
ChaCha20 randomness seeded from `options.randomSeed`; `Mulberry32` (with
JavaScript signed 32-bit seed conversion) remains available for legacy
`options.seed` compatibility.

## Build and verify

```sh
dotnet build Randseed.GameServerSdk.sln
dotnet run --project verification
```

The dependency-light verification executable reads the shared fixture at
`../protocol/fixtures/room-host-v1.json`, checks every PRNG `u32` vector, and
exercises host endpoint serialization, validation, request-size limits, and
sanitized callback errors using an in-process HTTP server.

See the [room-host v1 contract](../protocol/room-host-v1.md) for wire details.
