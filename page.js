{
  const { RULES, FAULTS, makeSession, breakIt, restart, step, play, trial } = globalThis.Sim;
  const $ = (id) => document.getElementById(id);
  const SPAN = 300;
  const RUNS = 1000;
  const SHORT = { feed: "Feed cut", shock: "Price shock", crash: "Bot crashed", lie: "Reports lost" };
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let session = play(19200, [{ tick: 70, kind: "lie" }, { tick: 190, kind: "shock" }], SPAN);
  let running = !calm;
  let looking = null;

  const money = (x) => `${x < -0.004 ? "−" : x > 0.004 ? "+" : ""}$${Math.abs(x).toFixed(2)}`;
  const count = (n) => String(n).replace("-", "−");
  const clock = (tick) => `${Math.floor(tick / 60)}:${String(tick % 60).padStart(2, "0")}`;

  const STATES = {
    open: "The guard lets it trade",
    blind: "Holding: no price is coming in",
    jump: "Holding: the price is moving too fast",
    silent: "Holding: the bot has gone silent",
    stopped: "Stopped. Only you can start it again.",
  };

  const BREAKS = [...Object.entries(FAULTS).map(([kind, { name }]) => [kind, name]), ["feed shock", "Cut the feed and shock the price"]];

  $("keys").innerHTML = BREAKS
    .map(([kinds, name]) => `<button id="break-${kinds.replace(" ", "-")}" data-kinds="${kinds}">${name}</button>`)
    .join("");

  $("rules").innerHTML = [
    `No price for ${RULES.stale} seconds: pull every order.`,
    `The price moves ${RULES.jump} cents in ${RULES.window} seconds: pull every order and wait ${RULES.calm} seconds.`,
    `The bot is silent for ${RULES.heartbeat} seconds: pull every order. When it returns, it reads its position from the exchange first.`,
    `Every ${RULES.audit} seconds: compare the bot's own count with the exchange's, and trust the exchange.`,
    `$${RULES.loss} below its best result: close the position and stop.`,
    "Once stopped, only a person can start it again.",
  ].map((rule) => `<li>${rule}</li>`).join("");

  const strip = (svg, rows, lines, { low, high, ticks, unit, labels, marks }) => {
    const width = svg.clientWidth;
    const height = svg.clientHeight;
    const left = 44;
    const right = width - 76;
    const top = marks ? 22 : 8;
    const bottom = height - 8;
    const first = rows[0].tick;
    const last = Math.max(rows.at(-1).tick, first + SPAN - 1);
    const x = (tick) => left + ((tick - first) / (last - first)) * (right - left);
    const y = (v) => bottom - ((v - low) / (high - low)) * (bottom - top);
    const bands = session.faults
      .map(({ tick, kind }) => ({ kind, from: Math.max(tick, first), to: Math.min(tick + FAULTS[kind].lasts, rows.at(-1).tick) }))
      .filter(({ from, to }) => to > from);
    let clear = -Infinity;
    const names = bands.map(({ kind, from }) => {
      const at = Math.min(x(from), right - 60);
      if (!marks || at < clear) return "";
      clear = at + SHORT[kind].length * 7.6 + 8;
      return `<text x="${at}" y="13">${SHORT[kind]}</text>`;
    });
    const path = (pick) => {
      let pen = "M";
      return rows.map((row) => {
        const v = pick(row);
        if (v === null) { pen = "M"; return ""; }
        const point = `${pen}${x(row.tick).toFixed(1)} ${y(v).toFixed(1)}`;
        pen = "L";
        return point;
      }).join("");
    };
    const ends = labels ? lines.slice(0, 2).map(({ pick }) => y(pick(rows.at(-1)))) : [];
    if (labels && Math.abs(ends[0] - ends[1]) < 16) {
      const middle = clampTo((ends[0] + ends[1]) / 2, top + 8, bottom - 8);
      const up = ends[0] <= ends[1] ? 0 : 1;
      ends[up] = middle - 8;
      ends[1 - up] = middle + 8;
    }
    svg.innerHTML = [
      ...bands.map(({ from, to }) => `<rect x="${x(from)}" y="${top}" width="${x(to) - x(from)}" height="${bottom - top}" fill="var(--fault)"/>`),
      ...ticks.map((t) => `<path d="M${left} ${y(t)}H${right}" stroke="var(--line)"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${unit(t)}</text>`),
      ...lines.map(({ pick, ink, wide, dash }) => `<path d="${path(pick)}" fill="none" stroke="${ink}" stroke-width="${wide ?? 2}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`),
      ...names,
      ...(labels ?? []).map((text, i) => `<text class="name" x="${right + 6}" y="${ends[i] + 4}">${text}</text>`),
      looking === null ? "" : `<path d="M${x(looking)} ${top}V${bottom}" stroke="var(--ink)" stroke-dasharray="3 3"/>`,
    ].join("");
    svg.scale = { first, last, left, right };
  };

  const clampTo = (v, low, high) => Math.min(high, Math.max(low, v));

  const steps = (low, high, gap) => {
    const out = [];
    for (let t = Math.ceil(low / gap) * gap; t <= high; t += gap) out.push(t);
    return out;
  };

  const lane = (i, key) => (row) => row.lanes[i][key];
  const both = (key) => [
    { pick: lane(1, key), ink: "var(--alarm)" },
    { pick: lane(0, key), ink: "var(--ink)" },
  ];

  const draw = () => {
    const rows = session.history.slice(-SPAN);
    const now = rows.at(-1);
    const [safe, bare] = now.lanes;
    for (const [id, { result, held }] of [["with", safe], ["without", bare]]) {
      const over = Math.abs(held) > RULES.cap;
      $(id).textContent = money(result);
      $(`${id}-holds`).textContent = `holds ${count(held)}, ${over ? "over its limit" : "the limit is"} ${over ? "of " : ""}${RULES.cap}`;
      $(`${id}-holds`).className = over ? "over" : "";
    }
    if ($("state").textContent !== STATES[safe.state]) $("state").textContent = STATES[safe.state];
    $("again").hidden = safe.state !== "stopped";
    for (const button of $("keys").children) {
      button.disabled = button.dataset.kinds.split(" ").some((kind) => session.tick < (session.market.until[kind] ?? 0));
    }

    const results = rows.flatMap((row) => row.lanes.map((l) => l.result));
    const low = Math.min(-4, ...results) - 2;
    const high = Math.max(8, ...results) + 2;
    const gap = [5, 10, 20, 50, 100, 200, 500].find((g) => (high - low) / g <= 5) ?? 1000;
    strip($("result"), rows, both("result"), {
      low, high, ticks: steps(low, high, gap), unit: (t) => (t < 0 ? `−$${-t}` : `$${t}`), labels: ["No guard", "Guard"], marks: true,
    });

    const reach = Math.max(120, ...rows.flatMap((row) => row.lanes.map((l) => Math.abs(l.held)))) + 10;
    strip($("held"), rows, both("held"), { low: -reach, high: reach, ticks: [-100, 0, 100], unit: count });

    const values = rows.map((row) => row.value);
    const floor = Math.min(...values) - 3;
    const roof = Math.max(...values) + 3;
    strip($("price"), rows, [
      { pick: lane(0, "bid"), ink: "var(--soft)", wide: 1 },
      { pick: lane(0, "ask"), ink: "var(--soft)", wide: 1 },
      { pick: (row) => row.value, ink: "var(--ink)" },
    ], { low: floor, high: roof, ticks: steps(floor, roof, roof - floor > 40 ? 20 : roof - floor > 16 ? 10 : 5), unit: (t) => `${t}¢` });

    const at = rows.find((row) => row.tick === looking) ?? now;
    const told = ({ result, held }) => `${money(result)}, holding ${count(held)}`;
    $("at").textContent = `${clock(at.tick)}: price ${at.value.toFixed(1)}¢. With the guard ${told(at.lanes[0])}. Without it ${told(at.lanes[1])}.`;

    const { log } = session.lanes[0];
    if ($("log").dataset.shown !== `${session.seed}:${log.length}`) {
      $("log").dataset.shown = `${session.seed}:${log.length}`;
      $("log").innerHTML = log.length
        ? log.slice(-40).reverse().map(({ tick, kind, text }) => `<li class="${kind}"><time>${clock(tick)}</time><span>${text.replace(/ -(?=\d)/g, " −")}</span></li>`).join("")
        : "<li><time>0:00</time><span>Nothing yet. Break something.</span></li>";
    }
  };

  const setRunning = (on) => {
    running = on;
    $("pause").textContent = on ? "Pause" : "Run";
  };

  $("keys").onclick = ({ target }) => {
    if (!target.dataset.kinds) return;
    for (const kind of target.dataset.kinds.split(" ")) breakIt(session, kind);
    setRunning(true);
    draw();
  };
  $("pause").onclick = () => setRunning(!running);
  $("again").onclick = () => { restart(session); setRunning(true); draw(); };
  $("fresh").onclick = () => {
    session = step(makeSession(1 + Math.floor(Math.random() * 1e9)));
    looking = null;
    setRunning(true);
    draw();
  };
  $("strips").onpointermove = ({ clientX }) => {
    const svg = $("result");
    const { first, last, left, right } = svg.scale;
    const part = (clientX - svg.getBoundingClientRect().left - left) / (right - left);
    looking = part < 0 || part > 1 ? null : Math.min(session.tick, Math.round(first + part * (last - first)));
    draw();
  };
  $("strips").onpointerleave = () => { looking = null; draw(); };

  setInterval(() => {
    if (!running || document.hidden) return;
    step(session);
    if (looking !== null) looking = Math.max(looking, session.tick - SPAN + 1);
    draw();
  }, 160);

  const studies = {};
  let chosen = 3;

  const drawStudy = () => {
    const { results } = studies[chosen];
    const svg = $("spread");
    const width = svg.clientWidth;
    const height = svg.clientHeight;
    const LOW = -80;
    const BIN = 5;
    const BINS = 26;
    const counts = [0, 1].map((i) => {
      const bins = Array(BINS).fill(0);
      for (const result of results) bins[clampTo(Math.floor((result[i] - LOW) / BIN), 0, BINS - 1)] += 1;
      return bins;
    });
    const top = Math.max(...counts.flat());
    const middle = (height - 26) / 2;
    const slot = width / BINS;
    const bar = (i, n, k) => {
      if (!n) return "";
      const tall = Math.max(2, (n / top) * (middle - 26));
      return `<rect x="${k * slot + 1}" width="${slot - 2}" y="${i ? middle + 1 : middle - 1 - tall}" height="${tall}" fill="var(${i ? "--alarm" : "--ink"})"/>`;
    };
    svg.innerHTML =
      counts.map((bins, i) => bins.map((n, k) => bar(i, n, k)).join("")).join("") +
      `<path d="M0 ${middle}H${width}" stroke="var(--line)"/>` +
      [-60, -40, -20, 0, 20, 40].map((v) => `<text x="${((v - LOW) / BIN) * slot}" y="${height - 4}" text-anchor="middle">${v < 0 ? `−$${-v}` : `$${v}`}</text>`).join("") +
      `<text class="name" x="0" y="${middle - 12}">With the guard</text><text class="name" x="0" y="${middle + 24}">Without it</text>`;

    const sorted = [0, 1].map((i) => results.map((r) => r[i]).sort((a, b) => a - b));
    const row = (name, read) => `<tr><th>${name}</th>${sorted.map((all) => `<td>${money(read(all))}</td>`).join("")}</tr>`;
    $("sums").innerHTML =
      row("Worst", (all) => all[0]) +
      row("Worst 1 in 20", (all) => all[Math.floor(all.length / 20)]) +
      row("Typical", (all) => all[Math.floor(all.length / 2)]) +
      row("Average", (all) => all.reduce((sum, r) => sum + r, 0) / all.length);
  };

  const work = () => {
    const study = studies[chosen] ??= { results: [] };
    const until = performance.now() + 24;
    while (study.results.length < RUNS && performance.now() < until) {
      study.results.push(trial(study.results.length + 1, chosen, 600));
    }
    drawStudy();
    if (study.results.length < RUNS) setTimeout(work, 16);
  };

  $("count").insertAdjacentHTML("beforeend", [0, 1, 2, 3, 4]
    .map((n) => `<label><input type="radio" name="count" id="count-${n}" value="${n}"${n === chosen ? " checked" : ""}><span>${n}</span></label>`)
    .join(""));
  $("count").onchange = ({ target }) => { chosen = Number(target.value); work(); };

  const resized = new ResizeObserver(() => { draw(); if (studies[chosen]) drawStudy(); });
  resized.observe($("strips"));
  resized.observe($("spread"));
  setRunning(running);
  draw();
  work();
}
