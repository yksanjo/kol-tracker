#!/usr/bin/env node
// Usage: node rank.mjs [daily|weekly|monthly]   (default: monthly)
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SNAP_DIR = join(ROOT, "snapshots");
const OUT_DIR = join(ROOT, "out");
mkdirSync(OUT_DIR, { recursive: true });

const tf = (process.argv[2] || "monthly").toLowerCase();
if (!["daily", "weekly", "monthly"].includes(tf)) {
  console.error("usage: node rank.mjs [daily|weekly|monthly]");
  process.exit(1);
}

const files = readdirSync(SNAP_DIR)
  .filter((f) => f.endsWith(".json") && !f.startsWith("_"))
  .sort();
if (files.length === 0) {
  console.error("no snapshots yet — run `node snapshot.mjs` first");
  process.exit(1);
}

const latestPath = join(SNAP_DIR, files.at(-1));
const latest = JSON.parse(readFileSync(latestPath, "utf8"));
const rows = latest[tf];
if (!rows || rows.length === 0) {
  console.error(`no ${tf} data in latest snapshot ${files.at(-1)}`);
  process.exit(2);
}

const sorted = [...rows].sort((a, b) => b.profit_sol - a.profit_sol);

const enriched = sorted.map((r, i) => ({
  rank: i + 1,
  ...r,
  has_twitter: !!r.twitter,
  has_telegram: !!r.telegram,
  total_trades: (r.wins ?? 0) + (r.losses ?? 0),
  win_rate:
    r.wins + r.losses > 0 ? r.wins / (r.wins + r.losses) : null,
}));

const tfLabel = { daily: "24h", weekly: "7d", monthly: "30d" }[tf];
const outBase = `kols_${tf}`;

writeFileSync(join(OUT_DIR, `${outBase}.json`), JSON.stringify(enriched, null, 2));

// CSV for sheets
const csvHeader =
  "rank,name,twitter,telegram,wallet,profit_sol,wins,losses,win_rate";
const csvRows = enriched.map((r) => {
  const safe = (v) =>
    v == null ? "" : `"${String(v).replace(/"/g, '""')}"`;
  return [
    r.rank,
    safe(r.name),
    safe(r.twitter),
    safe(r.telegram),
    r.wallet,
    r.profit_sol.toFixed(4),
    r.wins,
    r.losses,
    r.win_rate == null ? "" : r.win_rate.toFixed(3),
  ].join(",");
});
writeFileSync(join(OUT_DIR, `${outBase}.csv`), [csvHeader, ...csvRows].join("\n"));

// Markdown table
const lines = [];
lines.push(`# Top pump.fun KOLs — ${tfLabel} window`);
lines.push("");
lines.push(`Source: kolscan.io, snapshot ${latest.fetched_at}`);
lines.push("");
const withTwitter = enriched.filter((r) => r.has_twitter).length;
lines.push(`**${enriched.length} traders** · ${withTwitter} have public X handles · sorted by ${tfLabel} realized PnL.`);
lines.push("");
lines.push(`| # | Name | X handle | TG | Wallet | PnL (SOL) | W/L | Win % |`);
lines.push(`|---|------|----------|----|---|---|---|---|`);
for (const r of enriched) {
  const xhandle = r.twitter
    ? `[${r.twitter.replace("https://x.com/", "@")}](${r.twitter})`
    : "—";
  const tg = r.telegram ? "✓" : "—";
  const walletShort = `\`${r.wallet.slice(0, 4)}…${r.wallet.slice(-4)}\``;
  const winPct = r.win_rate == null ? "—" : (r.win_rate * 100).toFixed(0) + "%";
  lines.push(
    `| ${r.rank} | ${r.name || "—"} | ${xhandle} | ${tg} | ${walletShort} | +${r.profit_sol.toFixed(1)} | ${r.wins}/${r.losses} | ${winPct} |`,
  );
}

writeFileSync(join(OUT_DIR, `${outBase}.md`), lines.join("\n"));

console.log(`ranked ${enriched.length} traders for ${tfLabel} window`);
console.log(`  → out/${outBase}.json`);
console.log(`  → out/${outBase}.csv`);
console.log(`  → out/${outBase}.md`);
console.log(`  ${withTwitter}/${enriched.length} have X handles (reachable for DM)`);
console.log("");
console.log(`top 10 by ${tfLabel} PnL:`);
for (const r of enriched.slice(0, 10)) {
  const tw = r.twitter ? r.twitter.replace("https://x.com/", "@") : "(no twitter)";
  console.log(
    `  #${String(r.rank).padStart(2)}  ${r.name.padEnd(18)}  ${tw.padEnd(22)}  +${r.profit_sol.toFixed(1)} SOL  (${r.wins}W/${r.losses}L)`,
  );
}
