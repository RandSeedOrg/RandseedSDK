import type { ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";

const SLOW_CALLBACK_MS = 1_000;

type CallbackName = "tick" | "isGameOver";
type CallbackPhase = "request" | "manifest" | "callback" | "result" | "response";
type CallbackOutcome = "pending" | "finished" | "failed" | "aborted";

export interface CallbackTiming {
  enter(phase: CallbackPhase): void;
  fail(): void;
}

export function startCallbackTiming(callback: CallbackName, res: ServerResponse): CallbackTiming {
  const start = performance.now();
  const phaseMs: Record<CallbackPhase, number> = {
    request: 0, manifest: 0, callback: 0, result: 0, response: 0,
  };
  let phase: CallbackPhase = "request";
  let phaseStartMs = 0;
  let failurePhase: CallbackPhase | undefined;
  let complete = false;
  let warned = false;
  const elapsed = () => Math.floor(performance.now() - start);
  const emit = (outcome: CallbackOutcome, elapsedMs: number, observedPhase = phase) => {
    const durations = { ...phaseMs, [phase]: phaseMs[phase] + elapsedMs - phaseStartMs };
    try {
      console.warn("[server-sdk] callback timing", JSON.stringify({
        callback, outcome, phase: observedPhase, elapsedMs, phaseMs: durations,
      }));
    } catch {
      // A logging failure must not interrupt the request or response.
    }
  };
  const finish = (aborted: boolean) => {
    complete = true;
    clearTimeout(timer);
    res.off("finish", onFinish);
    res.off("close", onClose);
    const elapsedMs = elapsed();
    if (aborted || failurePhase || warned || elapsedMs >= SLOW_CALLBACK_MS) {
      emit(aborted ? "aborted" : failurePhase ? "failed" : "finished", elapsedMs, aborted ? phase : failurePhase);
    }
  };
  const onFinish = () => finish(false);
  const onClose = () => finish(!res.writableFinished);
  const timer = setTimeout(() => {
    warned = true;
    emit("pending", elapsed());
  }, SLOW_CALLBACK_MS).unref();
  res.once("finish", onFinish);
  res.once("close", onClose);

  const enter = (nextPhase: CallbackPhase) => {
    if (complete) return;
    const elapsedMs = elapsed();
    phaseMs[phase] += elapsedMs - phaseStartMs;
    phaseStartMs = elapsedMs;
    phase = nextPhase;
  };
  return {
    enter,
    fail() {
      failurePhase = phase;
      enter("response");
    },
  };
}
