// Pure helpers for the keeper (no network, no chain). Mirrors src/core in the app.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n) => String(n).padStart(2, "0");

function fmtBarrier(b) {
  return b >= 1000 ? b.toFixed(0) : b.toFixed(2);
}
function fmtUtc(ts) {
  const d = new Date(ts * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} UTC`;
}
function encodeName(asset, dir, barrier, endTs) {
  const name = `[LC] ${asset} ${dir === "down" ? "dips to" : "rises to"} $${fmtBarrier(barrier)} by ${fmtUtc(endTs)}`;
  if (Buffer.byteLength(name) > 64) throw new Error("name over 64 bytes: " + name);
  return name;
}
const NAME_RE = /^\[LC\] (SOL|BTC|ETH) (dips to|rises to) \$([0-9]+(?:\.[0-9]+)?) by /;
function parseName(name) {
  const m = NAME_RE.exec(name);
  return m ? { asset: m[1], dir: m[2] === "dips to" ? "down" : "up", barrier: Number(m[3]) } : null;
}
function decodeName(bytes) {
  const arr = Array.from(bytes);
  const end = arr.indexOf(0);
  return Buffer.from(end === -1 ? arr : arr.slice(0, end)).toString("utf8").trim();
}

function normCdf(z) {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}
function touchProbability(spot, barrier, sigma, seconds) {
  if (seconds <= 0) return 0;
  const d = Math.abs(Math.log(barrier / spot));
  const s = sigma * Math.sqrt(seconds / (365 * 86400));
  return d === 0 ? 1 : Math.min(1, 2 * normCdf(-d / s));
}
function realizedVol(candles) {
  const r = [];
  for (let i = 1; i < candles.length; i++) r.push(Math.log(candles[i].c / candles[i - 1].c));
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  const step = candles.length > 1 ? (candles[candles.length - 1].t - candles[0].t) / (candles.length - 1) : 3600;
  return Math.sqrt(v) * Math.sqrt((365 * 86400) / step);
}
function ladder(spot, dir, pcts) {
  const tick = spot >= 10000 ? 100 : spot >= 1000 ? 10 : spot >= 100 ? 0.5 : 0.05;
  return pcts.map((p) => Math.round((spot * (dir === "down" ? 1 - p : 1 + p)) / tick) * tick);
}

/**
 * Touch test over [from, to]. `candles` have { t, h, l, span } where span is
 * the candle length in seconds; only candles fully inside the window count,
 * so the caller supplies 1-minute candles for the partial edges.
 */
function touchedInWindow(candles, barrier, dir, from, to) {
  return candles.some((k) => k.t >= from && k.t + k.span <= to + 60 && (dir === "down" ? k.l <= barrier : k.h >= barrier));
}

/** Coinbase rows [time, low, high, open, close, volume] -> candles, ascending. */
function fromCoinbase(rows, span) {
  return rows.map(([t, l, h, o, c]) => ({ t, o, h, l, c, span })).sort((a, b) => a.t - b.t);
}

module.exports = { encodeName, parseName, decodeName, touchProbability, realizedVol, ladder, touchedInWindow, fromCoinbase, fmtUtc, normCdf };
