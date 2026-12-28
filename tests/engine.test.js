import assert from "node:assert/strict";
import { test } from "node:test";
import "../engine.js";

const { RULES, FAULTS, makeSession, breakIt, restart, step, play, planFaults, trial } = globalThis.Sim;
const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);
const guarded = (row) => row.lanes[0];
const flat = (row) => guarded(row).bid === null && guarded(row).ask === null;

test("the same seed and failures give the same session", () => {
  const faults = planFaults(9, 4, 600);
  assert.deepEqual(play(9, faults, 600).history, play(9, faults, 600).history);
});

test("the market never depends on what the bots do", () => {
  const calm = play(5, [], 400).history.map((row) => row.value);
  const hidden = play(5, [{ tick: 40, kind: "lie" }, { tick: 90, kind: "crash" }], 400).history.map((row) => row.value);
  assert.deepEqual(calm, hidden);
});

test("the guard has no order in the market while it holds or is stopped", () => {
  for (const seed of SEEDS) {
    for (const row of play(seed, planFaults(seed, 4, 600), 600).history) {
      if (guarded(row).state !== "open") assert.ok(flat(row));
    }
  }
});

test("a cut feed clears the guarded orders in time and leaves the others up", () => {
  for (const seed of SEEDS) {
    const { history, faults } = play(seed, [{ tick: 100, kind: "feed" }], 200);
    const from = faults[0].tick + RULES.stale;
    const during = history.filter(({ tick }) => tick >= from && tick < faults[0].tick + FAULTS.feed.lasts);
    assert.ok(during.every(flat));
    assert.ok(during.some(({ lanes }) => lanes[1].bid !== null || lanes[1].ask !== null));
  }
});

test("a crashed bot's guarded orders come down in time", () => {
  for (const seed of SEEDS) {
    const { history, faults } = play(seed, [{ tick: 100, kind: "crash" }], 200);
    const from = faults[0].tick + RULES.heartbeat;
    assert.ok(history.filter(({ tick }) => tick >= from && tick < faults[0].tick + FAULTS.crash.lasts).every(flat));
  }
});

test("lost trade reports never carry the guarded bot far past its limit", () => {
  const room = RULES.cap + RULES.size * RULES.audit;
  let worst = 0;
  for (const seed of SEEDS) {
    for (const { lanes } of play(seed, [{ tick: 60, kind: "lie" }, { tick: 160, kind: "crash" }, { tick: 260, kind: "lie" }], 500).history) {
      assert.ok(Math.abs(lanes[0].held) <= room);
      worst = Math.max(worst, Math.abs(lanes[1].held));
    }
  }
  assert.ok(worst > room);
});

test("a stopped guard stays stopped, holding nothing, until a person restarts it", () => {
  let stops = 0;
  for (const seed of SEEDS) {
    const session = play(seed, planFaults(seed, 4, 600), 600);
    const first = session.history.findIndex((row) => guarded(row).state === "stopped");
    if (first < 0) continue;
    stops += 1;
    const after = session.history.slice(first);
    assert.ok(after.every((row) => guarded(row).state === "stopped" && guarded(row).held === 0));
    assert.equal(new Set(after.map((row) => guarded(row).result)).size, 1);
    restart(session);
    step(session);
    assert.notEqual(guarded(session.history.at(-1)).state, "stopped");
  }
  assert.ok(stops > 10);
});

test("restart does nothing unless the guard has stopped the bot", () => {
  const session = play(3, [], 50);
  const before = JSON.stringify(session.lanes);
  restart(session);
  assert.equal(JSON.stringify(session.lanes), before);
});

test("a failure starts one second after the button and ends on time", () => {
  const session = makeSession(1);
  for (let i = 0; i < 20; i += 1) step(session);
  breakIt(session, "feed");
  for (let i = 0; i < 80; i += 1) step(session);
  const cut = session.history.filter(({ feed }) => !feed).map(({ tick }) => tick);
  assert.equal(cut[0], 21);
  assert.equal(cut.length, FAULTS.feed.lasts);
});

test("a price shock goes against what the bots hold", () => {
  for (const seed of SEEDS) {
    const before = play(seed, [], 120).history.at(-1);
    const held = before.lanes[0].held + before.lanes[1].held;
    const after = play(seed, [{ tick: 120, kind: "shock" }], 128).history.at(-1);
    if (held) assert.ok((after.value - before.value) * held < 0);
  }
});

test("a price shock with the feed cut costs the unguarded bot more in at least 19 of 20 markets", () => {
  const worse = SEEDS.filter((seed) => {
    const { history } = play(seed, [{ tick: 120, kind: "feed" }, { tick: 120, kind: "shock" }], 230);
    const [safe, bare] = [0, 1].map((i) => history.at(-1).lanes[i].result - history[119].lanes[i].result);
    return bare < safe;
  });
  assert.ok(worse.length >= SEEDS.length * 0.95);
});

test("over 1,000 markets the guard's worst loss is smaller, and quiet days cost it something", () => {
  const run = (count) => Array.from({ length: 1000 }, (_, i) => trial(i + 1, count, 600));
  const worst = (rows, i) => Math.min(...rows.map((row) => row[i]));
  const mean = (rows, i) => rows.reduce((sum, row) => sum + row[i], 0) / rows.length;
  const bad = run(3);
  const quiet = run(0);
  assert.ok(worst(bad, 0) > worst(bad, 1) / 2);
  assert.ok(mean(quiet, 0) < mean(quiet, 1));
});
