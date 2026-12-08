const test = require("node:test");
const assert = require("node:assert");
const L = require("./lib.cjs");

test("names round-trip", () => {
  const end = Date.UTC(2026, 11, 20) / 1000;
  const n = L.encodeName("SOL", "down", 118.5, end);
  assert.strictEqual(n, "[LC] SOL dips to $118.50 by Dec 20 00:00 UTC");
  assert.deepStrictEqual(L.parseName(n), { asset: "SOL", dir: "down", barrier: 118.5 });
  assert.strictEqual(L.decodeName([...Buffer.from(n), 0, 0, 0]), n);
});

test("touch only counts candles inside the window", () => {
  const k = [
    { t: 0, h: 101, l: 90, span: 3600 }, // before start: ignored
    { t: 3600, h: 101, l: 97, span: 3600 },
    { t: 7200, h: 103, l: 96, span: 3600 },
  ];
  assert.strictEqual(L.touchedInWindow(k, 95, "down", 3600, 10800), false);
  assert.strictEqual(L.touchedInWindow(k, 96, "down", 3600, 10800), true);
  assert.strictEqual(L.touchedInWindow(k, 103, "up", 3600, 10800), true);
  assert.strictEqual(L.touchedInWindow(k, 96, "down", 3600, 7200), false); // candle 7200 ends after the window
});

test("model agrees with the app", () => {
  assert.ok(Math.abs(L.touchProbability(100, 90, 0.8, 7 * 86400) - 2 * L.normCdf(Math.log(0.9) / (0.8 * Math.sqrt(7 / 365)))) < 1e-12);
  assert.deepStrictEqual(L.ladder(140, "down", [0.1]), [126]);
});

test("coinbase parsing", () => {
  const k = L.fromCoinbase([[120, 1, 3, 2, 2.5, 0], [60, 1, 2, 1.5, 1.8, 0]], 60);
  assert.deepStrictEqual(k.map((c) => c.t), [60, 120]);
  assert.strictEqual(k[1].h, 3);
});

test("wasTouched pages Coinbase candles and checks edges with 1m data", async () => {
  const calls = [];
  // synthetic market: price 100, one 1m wick to 94 at t0+15min (inside the first partial hour)
  const t0 = 1_800_000_000 + 1800; // half past an hour
  global.fetch = async (url) => {
    calls.push(url);
    const u = new URL(url);
    const g = Number(u.searchParams.get("granularity"));
    const s = Date.parse(u.searchParams.get("start")) / 1000;
    const e = Date.parse(u.searchParams.get("end")) / 1000;
    const rows = [];
    for (let t = s; t < e; t += g) rows.push([t, t === t0 + 900 && g === 60 ? 94 : 99, 101, 100, 100, 1]);
    return { ok: true, json: async () => rows.reverse() };
  };
  const { wasTouched } = require("./keeper.cjs");
  const end = t0 + 5 * 3600;
  assert.deepStrictEqual(await wasTouched("SOL", "down", 95, t0, end), { touched: true, src: "Coinbase" });
  assert.deepStrictEqual(await wasTouched("SOL", "down", 93, t0, end), { touched: false, src: "Coinbase" });
  assert.deepStrictEqual(await wasTouched("SOL", "up", 101, t0, end), { touched: true, src: "Coinbase" });
  assert.ok(calls.some((u) => u.includes("granularity=3600")));
});
