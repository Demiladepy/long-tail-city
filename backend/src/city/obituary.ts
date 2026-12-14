// Daily obituary: yesterday's (UTC) gravestones as facts and a 1200×675 card for X.
// Facts only: lifespan, peak liquidity, the transaction. Never "rug", "scam", "fraud", "honeypot".
// Token symbols are untrusted text: escaped for SVG, trimmed, and shown as plain text.
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import type { Tombstone } from "./city.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The official CoinGecko symbol, unmodified, from the brand kit (backend/assets/README.txt).
// Works from src/city (tsx) and dist/city (the image), both two levels below backend/.
const CG_SYMBOL = `data:image/svg+xml;base64,${readFileSync(
  fileURLToPath(new URL("../../assets/coingecko-symbol.svg", import.meta.url)),
).toString("base64")}`;

const require = createRequire(import.meta.url);
const FONTS = [
  require.resolve("@expo-google-fonts/instrument-serif/400Regular/InstrumentSerif_400Regular.ttf"),
  require.resolve("@expo-google-fonts/ibm-plex-mono/400Regular/IBMPlexMono_400Regular.ttf"),
  require.resolve("@expo-google-fonts/ibm-plex-mono/500Medium/IBMPlexMono_500Medium.ttf"),
];

const C = { ink: "#0B1020", paper: "#EDE6D6", fog: "#8A93A8", granite: "#9AA0A6", moss: "#4E5A4C", coral: "#FF5A4E", sodium: "#FFB547" };
export const OBIT_W = 1200;
export const OBIT_H = 675;

export interface Obituary {
  date: string; // the day the buildings fell (UTC), YYYY-MM-DD
  count: number;
  total_peak_liquidity_usd: number;
  shortest: ObitEntry | null;
  longest: ObitEntry | null;
  biggest: ObitEntry[]; // by peak liquidity, up to 5
  attribution: string;
  source: "live" | "mock";
}

export interface ObitEntry {
  id: string;
  symbol: string;
  lived_seconds: number | null;
  peak_liquidity_usd: number;
  collapsed_at: string;
  tx: string | null;
}

export function dayBefore(nowMs: number) {
  const d = new Date(nowMs);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 86_400_000;
  return { start, end: start + 86_400_000, date: new Date(start).toISOString().slice(0, 10) };
}

const entry = (t: Tombstone): ObitEntry => ({
  id: t.id,
  symbol: cleanSymbol(t.symbol),
  lived_seconds: t.lived_seconds,
  peak_liquidity_usd: t.peak_liquidity_usd,
  collapsed_at: t.collapsed_at,
  tx: t.tx,
});

export function cleanSymbol(s: string | null | undefined) {
  // Untrusted: strip control and bidi characters, cap the length.
  const plain = String(s ?? "?").replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, "").trim();
  return (plain || "?").slice(0, 14);
}

export function buildObituary(all: Tombstone[], nowMs: number, source: "live" | "mock" = "live"): Obituary {
  const { start, end, date } = dayBefore(nowMs);
  const day = all.filter((t) => {
    const at = Date.parse(t.collapsed_at);
    return at >= start && at < end;
  });
  const lived = day.filter((t) => t.lived_seconds != null);
  const byLife = [...lived].sort((a, b) => a.lived_seconds! - b.lived_seconds!);
  return {
    date,
    count: day.length,
    total_peak_liquidity_usd: day.reduce((s, t) => s + (t.peak_liquidity_usd || 0), 0),
    shortest: byLife[0] ? entry(byLife[0]) : null,
    longest: byLife.length > 1 ? entry(byLife[byLife.length - 1]) : null,
    biggest: [...day].sort((a, b) => b.peak_liquidity_usd - a.peak_liquidity_usd).slice(0, 5).map(entry),
    attribution: "Powered by CoinGecko API",
    source,
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function formatLived(sec: number | null) {
  if (sec == null) return "lifespan unknown";
  const m = Math.round(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function formatUsd(n: number) {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${Math.round(n)}`;
}

export function obituarySvg(o: Obituary): string {
  const serif = "Instrument Serif";
  const mono = "IBM Plex Mono";
  const longDate = new Date(`${o.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const stones = o.biggest
    .map((e, i, all) => {
      const x = (OBIT_W - (all.length * 210 - 90)) / 2 + i * 210;
      return `
    <g transform="translate(${x},372)">
      <path d="M0 150 V40 A60 40 0 0 1 120 40 V150 Z" fill="${C.granite}"/>
      <text x="60" y="64" font-family="${mono}" font-weight="500" font-size="20" fill="${C.ink}" text-anchor="middle">$${esc(e.symbol)}</text>
      <text x="60" y="96" font-family="${mono}" font-size="15" fill="${C.ink}" text-anchor="middle">${esc(formatLived(e.lived_seconds))}</text>
      <text x="60" y="122" font-family="${mono}" font-size="15" fill="${C.ink}" text-anchor="middle">peak ${esc(formatUsd(e.peak_liquidity_usd))}</text>
    </g>`;
    })
    .join("");
  const empty = o.count === 0 ? `<text x="600" y="420" font-family="${mono}" font-size="26" fill="${C.fog}" text-anchor="middle">No building fell. A quiet day in Long Tail City.</text>` : "";
  const line2 =
    o.count === 0
      ? ""
      : [
          `${formatUsd(o.total_peak_liquidity_usd)} peak liquidity between them`,
          o.shortest ? `shortest life ${formatLived(o.shortest.lived_seconds)} ($${o.shortest.symbol})` : null,
        ]
          .filter(Boolean)
          .join(" · ");
  const mockTag = o.source === "mock" ? `<text x="1140" y="70" font-family="${mono}" font-size="18" fill="${C.coral}" text-anchor="end">MOCK DATA · NOT REAL</text>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OBIT_W}" height="${OBIT_H}" viewBox="0 0 ${OBIT_W} ${OBIT_H}">
  <rect width="${OBIT_W}" height="${OBIT_H}" fill="${C.ink}"/>
  <ellipse cx="600" cy="640" rx="760" ry="190" fill="${C.moss}"/>
  <line x1="1110" y1="520" x2="1110" y2="300" stroke="${C.granite}" stroke-width="3"/>
  <circle cx="1110" cy="296" r="7" fill="${C.sodium}"/>
  <text x="60" y="78" font-family="${mono}" font-size="20" fill="${C.fog}" letter-spacing="3">LONG TAIL CITY · OBITUARY</text>
  ${mockTag}
  <text x="60" y="160" font-family="${serif}" font-size="64" fill="${C.paper}">${o.count === 1 ? "1 building fell" : `${o.count} buildings fell`} on ${esc(longDate)}</text>
  <text x="60" y="210" font-family="${mono}" font-size="22" fill="${C.fog}">${esc(line2)}</text>
  ${stones}${empty}
  <rect x="836" y="598" width="324" height="48" rx="8" fill="${C.paper}"/>
  <image x="848" y="607" width="30" height="30" href="${CG_SYMBOL}"/>
  <text x="1018" y="628" font-family="${mono}" font-weight="500" font-size="18" fill="${C.ink}" text-anchor="middle">Powered by CoinGecko API</text>
  <text x="60" y="630" font-family="${mono}" font-size="16" fill="${C.paper}">Lifespan = collapse − pool creation. Facts, not verdicts.</text>
</svg>`;
}

export function obituaryPng(o: Obituary): Buffer {
  const r = new Resvg(obituarySvg(o), {
    fitTo: { mode: "width", value: OBIT_W },
    font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "IBM Plex Mono" },
  });
  return r.render().asPng();
}
