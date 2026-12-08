import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Venue, Balances, Traction } from "./venue";
import { DemoVenue } from "./sim/demoVenue";
import { loadPrices, PriceData } from "./data/prices";
import { realizedVol, touchProbability, historicalTouchRate } from "./core/barrier";
import { Position, Side, VENUE_PRESETS, liqPrice, margin, distanceToLiq, isLiquidated, estimateLiqPrice } from "./core/perps";
import { ASSETS, Asset, CoverMarket, findCovers, planCover, fmtUtc, Candidate, Dir, ladder } from "./core/cover";
import { minOutput, MICRO } from "./core/amm";
import { Spark } from "./ui/Spark";

type Mode = "devnet" | "demo";
type Tab = "cover" | "markets" | "mine" | "how";

const usd = (n: number, d = 2) => (isFinite(n) ? `$${n.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}` : "–");
const pct = (n: number, d = 1) => (isFinite(n) ? `${(n * 100).toFixed(d)}%` : "–");
const musdc = (n: number) => (isFinite(n) ? `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} mUSDC` : "–");
const HORIZONS = [
  { label: "24 hours", secs: 86_400 },
  { label: "3 days", secs: 3 * 86_400 },
  { label: "7 days", secs: 7 * 86_400 },
];

export function App() {
  const params = new URLSearchParams(location.search);
  const [mode, setMode] = useState<Mode>(params.get("mode") === "demo" ? "demo" : "devnet");
  const [tab, setTab] = useState<Tab>("cover");
  const [asset, setAsset] = useState<Asset>("SOL");
  const [prices, setPrices] = useState<Partial<Record<Asset, PriceData>>>({});
  const [venue, setVenue] = useState<Venue | null>(null);
  const [markets, setMarkets] = useState<CoverMarket[]>([]);
  const [holdings, setHoldings] = useState<Record<string, number>>({});
  const [balances, setBalances] = useState<Balances | null>(null);
  const [status, setStatus] = useState("Loading prices…");
  const [toast, setToast] = useState<{ text: string; link?: string | null; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const demoRef = useRef<DemoVenue | null>(null);
  const [traction, setTraction] = useState<Traction | null>(null);

  // Position form
  const [side, setSide] = useState<Side>("long");
  const [entry, setEntry] = useState<number | "">("");
  const [leverage, setLeverage] = useState(10);
  const [notional, setNotional] = useState(1000);
  const [presetId, setPresetId] = useState(VENUE_PRESETS[0].id);
  const [liqOverride, setLiqOverride] = useState<number | "">("");
  const [horizon, setHorizon] = useState(HORIZONS[1].secs);
  const [coverPct, setCoverPct] = useState(1);
  const [pick, setPick] = useState<string | null>(null);

  const pd = prices[asset];
  const spot = pd?.spot ?? NaN;
  const sigma = useMemo(() => (pd ? realizedVol(pd.candles) : NaN), [pd]);
  const now = Math.floor(Date.now() / 1000);

  // 1) prices: each asset shows as soon as it loads, so one slow source can't block the page
  useEffect(() => {
    let left = ASSETS.length;
    ASSETS.forEach((a) =>
      loadPrices(a).then((p) => {
        setPrices((prev) => ({ ...prev, [a]: p }));
        if (--left === 0) setStatus((st) => (st === "Loading prices…" ? "" : st));
      }),
    );
  }, []);

  // 2) venue for the selected mode
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (mode === "demo") {
        if (ASSETS.some((a) => !prices[a])) return; // the demo seeds markets from all three prices
        if (!demoRef.current) {
          demoRef.current = new DemoVenue(
            ASSETS.map((a) => ({ asset: a, spot: prices[a]!.spot, sigma: realizedVol(prices[a]!.candles) })),
          );
        }
        setVenue(demoRef.current);
        return;
      }
      setStatus("Connecting to Solana devnet…");
      try {
        const { DevnetVenue } = await import("./chain/devnetVenue");
        const v = new DevnetVenue();
        const lc = await v.listMarkets();
        if (cancelled) return;
        setVenue(v);
        setStatus(lc.some((m) => !m.resolved) ? "" : "No open LiqCover markets on devnet right now. Switch to Demo to try the full flow.");
        v.fund().then((note) => note && setToast({ text: note }));
      } catch (e) {
        if (cancelled) return;
        setStatus(`Devnet unreachable (${(e as Error).message.slice(0, 80)}). Showing Demo mode.`);
        setMode("demo");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, mode === "demo" ? Object.keys(prices).length : 0]);

  const refresh = useCallback(async () => {
    if (!venue) return;
    try {
      const ms = await venue.listMarkets();
      setMarkets(ms);
      const [h, b] = await Promise.all([venue.holdings(ms), venue.balances()]);
      setHoldings(h);
      setBalances(b);
    } catch (e) {
      setToast({ text: `Refresh failed: ${(e as Error).message.slice(0, 120)}`, bad: true });
    }
  }, [venue]);

  useEffect(() => {
    refresh();
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), venue?.kind === "devnet" ? 20_000 : 5_000);
    return () => clearInterval(id);
  }, [refresh, venue]);

  // traction board: on-chain activity on all LiqCover markets (devnet)
  useEffect(() => {
    if (tab !== "markets" || !venue?.stats || !markets.length) return;
    venue.stats(markets).then(setTraction).catch(() => setTraction(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, venue, markets.length]);

  // default entry = spot
  useEffect(() => {
    if (isFinite(spot)) setEntry(Number(spot.toFixed(spot > 1000 ? 0 : 2)));
    setLiqOverride("");
    setPick(null);
  }, [asset, spot]);

  const preset = VENUE_PRESETS.find((p) => p.id === presetId)!;
  const pos: Position = {
    side,
    entry: Number(entry) || spot,
    leverage,
    notional,
    mmr: preset.mmr,
    liqOverride: liqOverride === "" ? null : Number(liqOverride),
  };
  const lp = liqPrice(pos);
  const dist = distanceToLiq(pos, spot);
  const pModel = touchProbability(spot, lp, sigma, horizon);
  const hist = pd ? historicalTouchRate(pd.candles, dist, horizon) : { rate: NaN, samples: 0 };
  const candidates: Candidate[] = useMemo(
    () => (isFinite(lp) && isFinite(spot) ? findCovers(markets, asset, pos, spot, sigma, horizon, now) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [markets, asset, side, lp, spot, sigma, horizon],
  );
  const chosen = candidates.find((c) => c.market.key === pick) ?? candidates[0];
  const plan = chosen ? planCover(pos, chosen, coverPct) : null;
  const dead = isFinite(spot) && isLiquidated(pos, spot);

  async function run<T>(label: string, f: () => Promise<T>, after?: (r: T) => void) {
    if (!venue) return;
    setBusy(true);
    setToast({ text: `${label}…` });
    try {
      const r = await f();
      const sig = typeof r === "string" ? r : null;
      setToast({ text: `${label}: done`, link: sig && venue.kind === "devnet" ? venue.explorer(sig, true) : null });
      after?.(r);
      await refresh();
    } catch (e) {
      setToast({ text: `${label} failed: ${(e as Error).message.slice(0, 200)}`, bad: true });
    } finally {
      setBusy(false);
    }
  }

  function buy() {
    if (!chosen || !plan?.quote || !venue) return;
    const q = plan.quote;
    run(`Buying ${(q.sharesOut / MICRO).toFixed(1)} YES cover`, () => venue.buyCover(chosen.market, q.usdcIn, minOutput(q.sharesOut)));
  }

  // "Create the missing market" (demo, or a devnet wallet with enough SOL)
  const wantDir: Dir = side === "long" ? "down" : "up";
  const suggestedBarrier = isFinite(lp) ? ladder(lp, wantDir, [-0.005])[0] : NaN; // just before liquidation
  const suggestedEnd = Math.ceil((now + Math.max(horizon, 86_400)) / 3600) * 3600;
  const suggestedBps = Math.round(Math.min(0.99, Math.max(0.01, touchProbability(spot, suggestedBarrier, sigma, suggestedEnd - now))) * 10_000);

  const myCovers = markets.filter((m) => holdings[m.key]);
  const assetMarkets = markets.filter((m) => m.asset === asset).sort((a, b) => a.endTs - b.endTs || a.barrier - b.barrier);

  return (
    <div className="wrap">
      <header>
        <div className="brand">
          <img src="./icon.svg" alt="" />
          <div>
            <h1>LiqCover</h1>
            <p>Liquidation cover for Solana perps, priced and traded on pm-AMM prediction markets.</p>
          </div>
        </div>
        <div className="modes">
          <button className={mode === "devnet" ? "on" : ""} onClick={() => setMode("devnet")}>Devnet</button>
          <button className={mode === "demo" ? "on" : ""} onClick={() => setMode("demo")}>Demo</button>
        </div>
      </header>

      <div className="bar">
        <div className="assets">
          {ASSETS.map((a) => (
            <button key={a} className={a === asset ? "on" : ""} onClick={() => setAsset(a)}>
              {a} <span>{prices[a] ? usd(prices[a]!.spot, prices[a]!.spot > 1000 ? 0 : 2) : "…"}</span>
            </button>
          ))}
        </div>
        <div className="wallet">
          {venue?.kind === "devnet" ? "Burner wallet (devnet)" : "Demo wallet"}
          {balances && <b>{musdc(balances.usdc)}</b>}
          {balances && venue?.kind === "devnet" && <span>{balances.sol.toFixed(3)} SOL</span>}
          {venue?.kind === "devnet" && venue.address && (
            <a href={venue.explorer(venue.address, false) ?? "#"} target="_blank" rel="noreferrer">{venue.address.slice(0, 4)}…{venue.address.slice(-4)}</a>
          )}
        </div>
      </div>
      {pd && (
        <div className="src">
          Price source: {pd.source} · realised vol {pct(sigma, 0)} / yr {!pd.live && <em> (offline)</em>}
          <Spark candles={pd.candles} lines={isFinite(lp) ? [{ y: lp, color: "#ff5a6e" }, ...(chosen ? [{ y: chosen.market.barrier, color: "#14f195" }] : [])] : []} />
        </div>
      )}
      {status && <div className="note">{status}</div>}

      <nav>
        {([
          ["cover", "Cover my position"],
          ["markets", `Cover markets (${assetMarkets.filter((m) => !m.resolved).length})`],
          ["mine", `My covers (${myCovers.length})`],
          ["how", "How it works"],
        ] as [Tab, string][]).map(([t, l]) => (
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{l}</button>
        ))}
      </nav>

      {tab === "cover" && (
        <section className="grid2">
          <div className="card">
            <h2>1. Your perp position</h2>
            <div className="seg">
              <button className={side === "long" ? "on long" : ""} onClick={() => setSide("long")}>Long</button>
              <button className={side === "short" ? "on short" : ""} onClick={() => setSide("short")}>Short</button>
            </div>
            <label>Entry price<input type="number" value={entry} onChange={(e) => setEntry(e.target.value === "" ? "" : Number(e.target.value))} /></label>
            <label>Leverage: {leverage}x<input type="range" min={2} max={50} value={leverage} onChange={(e) => setLeverage(Number(e.target.value))} /></label>
            <label>Position size (USD notional)<input type="number" value={notional} onChange={(e) => setNotional(Number(e.target.value))} /></label>
            <label>Venue margin rules
              <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
                {VENUE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <label>Exact liquidation price from your venue (optional)
              <input type="number" placeholder={`estimate ${usd(estimateLiqPrice(pos))}`} value={liqOverride} onChange={(e) => setLiqOverride(e.target.value === "" ? "" : Number(e.target.value))} />
            </label>
            <label>Protect me for
              <select value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
                {HORIZONS.map((h) => <option key={h.secs} value={h.secs}>{h.label}</option>)}
              </select>
            </label>
            <label>Cover size: {Math.round(coverPct * 100)}% of margin<input type="range" min={0.25} max={2} step={0.05} value={coverPct} onChange={(e) => setCoverPct(Number(e.target.value))} /></label>
          </div>

          <div className="card">
            <h2>2. Your liquidation risk</h2>
            {dead ? (
              <p className="bad">At the current price this position would already be liquidated. Check the entry price.</p>
            ) : (
              <div className="stats">
                <div><span>Liquidation price</span><b className="red">{usd(lp)}</b><small>{pct(dist)} from spot</small></div>
                <div><span>Margin at risk</span><b>{usd(margin(pos))}</b><small>lost if liquidated</small></div>
                <div><span>Chance of liquidation</span><b>{pct(pModel)}</b><small>model, next {HORIZONS.find((h) => h.secs === horizon)?.label}</small></div>
                <div><span>Happened in history</span><b>{pct(hist.rate)}</b><small>{hist.samples} windows, last 2 weeks</small></div>
              </div>
            )}

            <h2>3. Cover</h2>
            {!candidates.length ? (
              <div className="empty">
                <p>No open {asset} market pays out before your liquidation and lasts {HORIZONS.find((h) => h.secs === horizon)?.label.toLowerCase()}.</p>
                {venue && balances && isFinite(suggestedBarrier) && !dead && (
                  venue.canCreate(balances) ? (
                    <button disabled={busy} onClick={() => run("Creating cover market", () => venue.createMarket(asset, wantDir, suggestedBarrier, suggestedEnd, suggestedBps, 200))}>
                      Create "{asset} {wantDir === "down" ? "dips to" : "rises to"} {usd(suggestedBarrier)} by {fmtUtc(suggestedEnd)}" at {pct(suggestedBps / 10_000)} with 200 mUSDC liquidity
                    </button>
                  ) : (
                    <p className="muted">Creating a market needs ~0.05 devnet SOL; burner wallets get 0.02. Pick a lower leverage or a shorter horizon, or try Demo mode.</p>
                  )
                )}
              </div>
            ) : (
              <>
                <table>
                  <thead><tr><th>Market</th><th>Ends</th><th>Price</th><th>Fair</th></tr></thead>
                  <tbody>
                    {candidates.slice(0, 5).map((c) => (
                      <tr key={c.market.key} className={c === chosen ? "sel" : ""} onClick={() => setPick(c.market.key)}>
                        <td>{c.market.dir === "down" ? "dips to" : "rises to"} {usd(c.market.barrier)}<small> {pct(c.gapToLiq)} before liq</small></td>
                        <td>{fmtUtc(c.market.endTs)}</td>
                        <td>{pct(c.market.pool.price)}</td>
                        <td>{pct(c.fair)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {plan && (
                  <div className="plan">
                    <p>
                      Buy <b>{plan.quote ? (plan.quote.sharesOut / MICRO).toFixed(1) : "–"} YES</b> of “{chosen!.market.name.replace("[LC] ", "")}” for{" "}
                      <b>{musdc(plan.premium)}</b> ({pct(plan.premiumPctOfMargin)} of your margin). Market price looks <b className={plan.verdict}>{plan.verdict}</b> vs the model.
                    </p>
                    <div className="scen">
                      <div className="red"><span>If you get liquidated</span><b>{musdc(plan.quote ? plan.quote.sharesOut / MICRO : NaN)}</b><small>paid to you · net {musdc(plan.netIfLiquidated)} instead of −{musdc(margin(pos))}</small></div>
                      <div><span>If price never touches {usd(chosen!.market.barrier)}</span><b>−{musdc(plan.premium)}</b><small>the premium, like insurance</small></div>
                    </div>
                    {!plan.quote ? (
                      <p className="bad">This pool is too shallow for that much cover. Lower the cover size.</p>
                    ) : (
                      <button className="cta" disabled={busy || !venue || (balances?.usdc ?? 0) < plan.premium} onClick={buy}>
                        Buy cover for {musdc(plan.premium)}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {tab === "markets" && (
        <section className="card">
          {venue?.kind === "devnet" && traction && (
            <div className="stats traction">
              <div><span>Cover markets on devnet</span><b>{traction.markets}</b><small>all assets</small></div>
              <div><span>Trades</span><b>{traction.trades}</b><small>on-chain, after creation</small></div>
              <div><span>Position holders</span><b>{traction.holders}</b><small>YES/NO token accounts</small></div>
              <div><span>Liquidity in pools</span><b>{musdc(traction.poolValue)}</b><small>pm-AMM pool value</small></div>
            </div>
          )}
          <h2>{asset} cover markets</h2>
          <p className="muted">Each market resolves YES if {asset}/USD touches the barrier at any time before it ends (1-minute highs and lows). Prices are live pm-AMM quotes; “fair” is the barrier-touch model at today’s realised vol.</p>
          <table>
            <thead><tr><th>Market</th><th>Ends</th><th>YES price</th><th>Fair</th><th>Pool</th><th></th></tr></thead>
            <tbody>
              {assetMarkets.map((m) => {
                const fair = m.resolved ? NaN : touchProbability(spot, m.barrier, sigma, m.endTs - now);
                return (
                  <tr key={m.key}>
                    <td>{m.name.replace("[LC] ", "")}</td>
                    <td>{m.resolved ? (m.winningSide === 1 ? "Resolved YES" : "Resolved NO") : m.endTs < now ? "Awaiting resolution" : fmtUtc(m.endTs)}</td>
                    <td>{m.resolved ? "–" : pct(m.pool.price)}</td>
                    <td>{pct(fair)}</td>
                    <td>{venue?.kind === "devnet" ? <a href={venue.explorer(m.key, false)!} target="_blank" rel="noreferrer">#{m.marketId}</a> : `#${m.marketId}`}</td>
                    <td>{venue instanceof DemoVenue && !m.resolved && (
                      <span className="mini">
                        <button onClick={() => { (venue as DemoVenue).resolve(m.key, "yes"); refresh(); }}>touch</button>
                        <button onClick={() => { (venue as DemoVenue).resolve(m.key, "no"); refresh(); }}>expire</button>
                      </span>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {venue instanceof DemoVenue && <p className="muted">Demo only: “touch” and “expire” settle a market by hand so you can try claiming. On devnet the LiqCover keeper settles from exchange price data.</p>}
        </section>
      )}

      {tab === "mine" && (
        <section className="card">
          <h2>My covers</h2>
          {!myCovers.length ? <p className="muted">No cover yet. Size one on the first tab.</p> : (
            <table>
              <thead><tr><th>Market</th><th>YES held</th><th>Value now</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {myCovers.map((m) => (
                  <tr key={m.key}>
                    <td>{m.name.replace("[LC] ", "")}</td>
                    <td>{holdings[m.key].toFixed(2)}</td>
                    <td>{m.resolved ? musdc(m.winningSide === 1 ? holdings[m.key] : 0) : musdc(holdings[m.key] * m.pool.price)}</td>
                    <td>{m.resolved ? (m.winningSide === 1 ? "Paid out" : "Expired") : m.endTs < now ? "Awaiting resolution" : `Active to ${fmtUtc(m.endTs)}`}</td>
                    <td>{m.resolved && <button disabled={busy} onClick={() => run(m.winningSide === 1 ? "Claiming payout" : "Clearing expired cover", () => venue!.claim(m))}>{m.winningSide === 1 ? "Claim" : "Clear"}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {venue?.kind === "devnet" && (
            <p className="muted">Your burner wallet lives in this browser. <button className="link" onClick={() => { const k = (venue as unknown as { exportKey(): string | null }).exportKey(); if (k) navigator.clipboard.writeText(k); setToast({ text: "Secret key copied (devnet only)" }); }}>Copy its key</button> to keep it.</p>
          )}
        </section>
      )}

      {tab === "how" && <How />}

      {toast && (
        <div className={`toast ${toast.bad ? "bad" : ""}`} onClick={() => setToast(null)}>
          {toast.text} {toast.link && <a href={toast.link} target="_blank" rel="noreferrer">view tx</a>}
        </div>
      )}
      <footer>Devnet only: mUSDC has no value. Not financial advice. Built for the Solana Perps &amp; Prediction Markets hackathon on <a href="https://github.com/sparkfun-labs/pm-amm" target="_blank" rel="noreferrer">pm-AMM</a>.</footer>
    </div>
  );
}

function How() {
  return (
    <section className="card prose">
      <h2>Why this exists</h2>
      <p>Perps traders on Solana get liquidated in fast wicks and lose their whole margin. A stop-loss can slip or be skipped in a gap, and there is no way today to buy protection that pays exactly when you are liquidated.</p>
      <p>LiqCover turns that protection into a prediction market. “SOL dips to $118.50 by Dec 20” is a YES/NO question. A long liquidated at $117 must pass $118.50 first, so a YES share in that market pays $1 every time that position is liquidated before the date.</p>
      <h2>How a trade works</h2>
      <ol>
        <li>Enter your position (or paste the exact liquidation price your venue shows).</li>
        <li>LiqCover finds open barrier markets that pay out no later than your liquidation and last as long as you want protection.</li>
        <li>It sizes the YES purchase so a touch pays back the margin you would lose, quotes it on the live pm-AMM curve (2% fee included), and compares the price with a barrier-touch model and with recent history.</li>
        <li>One tap buys the cover. When the market ends, the keeper settles it from 1-minute exchange candles; if the barrier was touched, you claim 1 mUSDC per YES.</li>
      </ol>
      <h2>Why pm-AMM and Solana</h2>
      <p>Each cover is an SPL token, so it is transferable, sellable before expiry, and composable with perps venues in one transaction. pm-AMM’s time-decaying liquidity (L·√(T−t)) suits expiring cover: LPs are not run over as the deadline nears, and their liquidity is returned as the market approaches resolution. Solana fees make $5 policies practical.</p>
      <h2>Who sells the cover?</h2>
      <p>Liquidity providers and traders who think wicks are overpriced: in effect they sell short-dated barrier options to leveraged traders and earn the premium plus pm-AMM LP fees.</p>
      <h2>Limits (honest list)</h2>
      <ul>
        <li>Resolution is by the market creator (pm-AMM has no oracle yet). The LiqCover keeper is open source and settles from public candles; a Pyth/Switchboard on-chain resolver is next.</li>
        <li>Liquidation price estimates are generic. Paste your venue’s exact number for precise cover.</li>
        <li>Basis risk: a barrier above your liquidation price pays slightly more often than you are liquidated (that is the safe direction).</li>
      </ul>
    </section>
  );
}
