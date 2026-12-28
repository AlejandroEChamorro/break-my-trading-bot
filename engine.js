{
  const RULES = {
    start: 500,
    size: 10,
    cap: 100,
    edge: 1,
    stale: 3,
    jump: 6,
    window: 5,
    calm: 15,
    heartbeat: 3,
    audit: 5,
    loss: 15,
    exitCost: 2,
  };

  const FAULTS = {
    shock: { name: "Shock the price", lasts: 7 },
    feed: { name: "Cut the price feed", lasts: 45 },
    crash: { name: "Crash the bot", lasts: 12 },
    lie: { name: "Lose its trade reports", lasts: 40 },
  };

  const random = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

  const makeMarket = (seed) => ({ draw: random(seed), value: 50, home: 50, until: {}, push: 0 });

  const moveMarket = (market, tick) => {
    const [a, b, c, d, e, f] = Array.from({ length: 6 }, market.draw);
    const noise = Math.sqrt(-2 * Math.log(1 - a)) * Math.cos(2 * Math.PI * b);
    const news = c < 1 / 400 ? (d < 0.5 ? -8 : 8) : 0;
    const shock = tick < (market.until.shock ?? 0) ? market.push : 0;
    market.home = clamp(market.home + news + shock, 10, 90);
    market.value = clamp(market.value + 0.35 * noise + 0.01 * (market.home - market.value) + news + shock, 5, 95);
    return {
      tick,
      value: market.value,
      feed: tick >= (market.until.feed ?? 0),
      trader: e < 0.3 ? (f < 0.5 ? "buys" : "sells") : null,
    };
  };

  const makeLane = (guarded) => ({
    guarded,
    cash: RULES.start,
    held: 0,
    orders: { bid: null, ask: null },
    bot: { alive: true, believes: 0, price: null, beat: 0 },
    guard: { state: "open", since: 0, prices: [], high: RULES.start, seenAt: 0 },
    log: [],
  });

  const worth = (lane, value) => lane.cash + (lane.held * value) / 100;

  const trade = (lane, contracts, price, reported) => {
    lane.held += contracts;
    lane.cash -= (contracts * price) / 100;
    if (reported) lane.bot.believes += contracts;
  };

  const fill = (lane, now, lying) => {
    const { bid, ask } = lane.orders;
    const reported = lane.bot.alive && !lying;
    if (bid !== null && (bid > now.value + 0.5 || (now.trader === "sells" && bid >= now.value - 2))) {
      trade(lane, RULES.size, bid, reported);
      lane.orders.bid = null;
    }
    if (ask !== null && (ask < now.value - 0.5 || (now.trader === "buys" && ask <= now.value + 2))) {
      trade(lane, -RULES.size, ask, reported);
      lane.orders.ask = null;
    }
  };

  const quote = (bot) => {
    if (bot.price === null) return { bid: null, ask: null };
    return {
      bid: bot.believes + RULES.size <= RULES.cap ? bot.price - RULES.edge : null,
      ask: bot.believes - RULES.size >= -RULES.cap ? bot.price + RULES.edge : null,
    };
  };

  const say = (lane, tick, kind, text) => lane.log.push({ tick, kind, text });

  const hold = (lane, now, state, text) => {
    if (lane.guard.state === state) return;
    lane.guard.state = state;
    lane.guard.since = now.tick;
    say(lane, now.tick, state === "stopped" ? "stop" : "hold", text);
  };

  const inspect = (lane, now) => {
    const { guard, bot } = lane;
    const total = worth(lane, now.value);
    guard.high = Math.max(guard.high, total);
    if (guard.state === "stopped") return;

    if (guard.high - total >= RULES.loss) {
      const closing = lane.held;
      if (closing) trade(lane, -closing, now.value - Math.sign(closing) * RULES.exitCost, false);
      bot.believes = 0;
      hold(lane, now, "stopped", `Down $${RULES.loss} from its best. Closed the position and stopped. Only a person can start it again.`);
      return;
    }
    if (now.feed) {
      guard.seenAt = now.tick;
      guard.prices.push(now.value);
      if (guard.prices.length > RULES.window) guard.prices.shift();
    }
    if (!bot.alive && now.tick - bot.beat >= RULES.heartbeat) {
      hold(lane, now, "silent", `The bot has said nothing for ${RULES.heartbeat} seconds. Pulled its orders.`);
      return;
    }
    if (now.tick - guard.seenAt >= RULES.stale) {
      hold(lane, now, "blind", `No price for ${RULES.stale} seconds. Pulled its orders.`);
      return;
    }
    if (now.feed && Math.max(...guard.prices) - Math.min(...guard.prices) >= RULES.jump) {
      hold(lane, now, "jump", `The price moved ${RULES.jump} cents in ${RULES.window} seconds. Pulled its orders.`);
      guard.since = now.tick;
      return;
    }
    if (now.tick % RULES.audit === 0 && bot.alive && bot.believes !== lane.held) {
      say(lane, now.tick, "hold", `The bot counts ${bot.believes} contracts, the exchange says ${lane.held}. Corrected the bot.`);
      bot.believes = lane.held;
    }
    const waiting = guard.state === "jump" && now.tick - guard.since < RULES.calm;
    if (guard.state !== "open" && !waiting && bot.alive && now.feed) {
      if (guard.state === "silent") bot.believes = lane.held;
      const why = { silent: "The bot is back and has read its position from the exchange.", blind: "Prices are back.", jump: "The price has calmed down." };
      say(lane, now.tick, "go", `${why[guard.state]} Trading again.`);
      guard.state = "open";
    }
  };

  const moveLane = (lane, now, until) => {
    fill(lane, now, now.tick < (until.lie ?? 0));
    const { bot, guard } = lane;
    const alive = now.tick >= (until.crash ?? 0);
    if (alive && !bot.alive) bot.believes = 0;
    bot.alive = alive;
    if (alive) {
      bot.beat = now.tick;
      if (now.feed) bot.price = Math.round(now.value);
    }
    if (lane.guarded) inspect(lane, now);
    if (lane.guarded && guard.state !== "open") lane.orders = { bid: null, ask: null };
    else if (alive) lane.orders = quote(bot);
  };

  const makeSession = (seed) => ({
    seed,
    tick: 0,
    market: makeMarket(seed),
    lanes: [makeLane(true), makeLane(false)],
    faults: [],
    history: [],
  });

  const breakIt = (session, kind) => {
    const { market, tick } = session;
    if (kind === "shock") market.push = session.lanes[0].held + session.lanes[1].held < 0 ? 4 : -4;
    market.until[kind] = tick + 1 + FAULTS[kind].lasts;
    session.faults.push({ tick: tick + 1, kind });
  };

  const restart = (session) => {
    const { guard, bot, held, log } = session.lanes[0];
    if (guard.state !== "stopped") return;
    guard.state = "open";
    guard.high = worth(session.lanes[0], session.market.value);
    guard.prices = [];
    bot.believes = held;
    log.push({ tick: session.tick, kind: "person", text: "You started it again." });
  };

  const step = (session) => {
    session.tick += 1;
    const now = moveMarket(session.market, session.tick);
    for (const lane of session.lanes) moveLane(lane, now, session.market.until);
    session.history.push({
      tick: now.tick,
      value: now.value,
      feed: now.feed,
      lanes: session.lanes.map((lane) => ({
        result: worth(lane, now.value) - RULES.start,
        held: lane.held,
        state: lane.guarded ? lane.guard.state : "open",
        ...lane.orders,
      })),
    });
    return session;
  };

  const play = (seed, faults, ticks) => {
    const session = makeSession(seed);
    while (session.tick < ticks) {
      for (const fault of faults) if (fault.tick === session.tick) breakIt(session, fault.kind);
      step(session);
    }
    return session;
  };

  const planFaults = (seed, count, ticks) => {
    const draw = random(seed ^ 0x5bd1e995);
    const kinds = Object.keys(FAULTS);
    return Array.from({ length: count }, () => ({
      tick: 30 + Math.floor(draw() * (ticks - 90)),
      kind: kinds[Math.floor(draw() * kinds.length)],
    }));
  };

  const trial = (seed, count, ticks) =>
    play(seed, planFaults(seed, count, ticks), ticks).history.at(-1).lanes.map((lane) => lane.result);

  globalThis.Sim = { RULES, FAULTS, makeSession, breakIt, restart, step, play, planFaults, trial, worth };
}
