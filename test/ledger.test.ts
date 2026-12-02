import { test } from "node:test";
import assert from "node:assert/strict";
import { throttleStatus, parseDuration, type LedgerEvent } from "../src/faucets/ledger.ts";
import type { Faucet } from "../src/faucets/types.ts";

const f = (scope: "address" | "account"): Faucet => ({
  id: "f1",
  name: "F1",
  url: "https://example.test",
  drips: [],
  cooldown: { hours: 24, scope },
  requires: [],
  friction: 1,
});
const A = "0xaaaa";
const B = "0xbbbb";
const now = new Date("2026-12-01T12:00:00Z");
const session = (t: string, address: string, faucets: string[], outcome: "funded" | "timeout"): LedgerEvent => ({
  t, type: "session", session: "s", chain: "base-sepolia", token: "USDC", address, faucets, before: "0", after: outcome === "funded" ? "1" : "0", outcome,
});

test("a sole-faucet funded session throttles that address for the cooldown", () => {
  const ev = [session("2026-12-01T06:00:00Z", A, ["f1"], "funded")];
  assert.equal(throttleStatus(f("address"), A, ev, now).state, "throttled");
  assert.equal(throttleStatus(f("address"), B, ev, now).state, "ready");
  assert.equal(throttleStatus(f("address"), A, ev, new Date("2026-12-02T07:00:00Z")).state, "ready");
});

test("account-scoped limits follow you to a new address", () => {
  const ev = [session("2026-12-01T06:00:00Z", A, ["f1"], "funded")];
  assert.equal(throttleStatus(f("account"), B, ev, now).state, "throttled");
});

test("multi-faucet sessions are only 'likely-claimed'; timeouts don't throttle", () => {
  assert.equal(throttleStatus(f("address"), A, [session("2026-12-01T06:00:00Z", A, ["f1", "f2"], "funded")], now).state, "likely-claimed");
  assert.equal(throttleStatus(f("address"), A, [session("2026-12-01T06:00:00Z", A, ["f1"], "timeout")], now).state, "ready");
});

test("explicit throttle and clear", () => {
  const ev: LedgerEvent[] = [{ t: "2026-12-01T11:00:00Z", type: "throttle", faucet: "f1", until: "2026-12-01T13:00:00Z" }];
  assert.equal(throttleStatus(f("account"), A, ev, now).state, "throttled");
  ev.push({ t: "2026-12-01T11:30:00Z", type: "clear", faucet: "f1" });
  assert.equal(throttleStatus(f("account"), A, ev, now).state, "ready");
});

test("parseDuration", () => {
  assert.equal(parseDuration("24h"), 86400_000);
  assert.equal(parseDuration("1h30m"), 5400_000);
  assert.throws(() => parseDuration("soon"));
  assert.throws(() => parseDuration("5x"));
});
