# In-game purchase messages v1

The Node.js and Rust Server SDKs use this shared
[message fixture](./fixtures/in-game-purchase-messages-v1.json) when a purchase
response does not contain a safe platform-authored message. Both SDKs must
return the same `userMessage` for the same status, code, and HTTP status.

An explicit safe `userMessage` (or the platform error envelope's safe
`message`) takes precedence over SDK defaults. Unknown result statuses use the
fixture's `unknownStatus` message. Unknown HTTP error codes use the
`uncertainHttpError` fallback for 429/5xx and `rejectedHttpError` otherwise.
The SDK never displays UI; games may forward the safe fields privately to the
purchasing player and display or localize them.

`INSUFFICIENT_BALANCE` is only mapped with `DECLINED_NO_DEBIT`. Do not infer
that reason from a provider error, an HTTP status, or a free-form message.
`POSTED` confirms payment, not item fulfillment. The game must wait until it
applies the separate fulfillment event before saying the item was delivered.

The messages are English defaults. The stable code is the localization key;
games may replace `userMessage` with localized copy based on that code.
