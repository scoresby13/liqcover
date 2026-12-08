import type { Candle } from "../core/barrier";

/** Tiny price chart with horizontal reference lines (liquidation, barrier). */
export function Spark({ candles, lines }: { candles: Candle[]; lines: { y: number; color: string }[] }) {
  if (candles.length < 2) return null;
  const W = 260;
  const H = 46;
  const ys = [...candles.map((c) => c.c), ...lines.map((l) => l.y)];
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const sy = (v: number) => H - 3 - ((v - lo) / (hi - lo || 1)) * (H - 6);
  const sx = (i: number) => (i / (candles.length - 1)) * W;
  const d = candles.map((c, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)},${sy(c.c).toFixed(1)}`).join("");
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-label="price, last two weeks">
      {lines.map((l, i) => <line key={i} x1={0} x2={W} y1={sy(l.y)} y2={sy(l.y)} stroke={l.color} strokeDasharray="3 3" />)}
      <path d={d} fill="none" stroke="#9fb3d1" strokeWidth={1.4} />
    </svg>
  );
}
