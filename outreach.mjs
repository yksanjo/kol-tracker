#!/usr/bin/env node
// Build a unified, deduped outreach list across daily/weekly/monthly.
// Each wallet ranked by best appearance: lowest rank wins, monthly preferred as tiebreaker.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SNAP_DIR = join(ROOT, "snapshots");
const OUT_DIR = join(ROOT, "out");
mkdirSync(OUT_DIR, { recursive: true });

const files = readdirSync(SNAP_DIR)
  .filter((f) => f.endsWith(".json") && !f.startsWith("_"))
  .sort();
if (files.length === 0) {
  console.error("no snapshots — run `node snapshot.mjs`");
  process.exit(1);
}
const latest = JSON.parse(readFileSync(join(SNAP_DIR, files.at(-1)), "utf8"));

const tfPriority = { monthly: 3, weekly: 2, daily: 1 };
const merged = new Map();
for (const tf of ["monthly", "weekly", "daily"]) {
  (latest[tf] || []).forEach((r, idx) => {
    const rank = idx + 1;
    const prev = merged.get(r.wallet);
    if (!prev) {
      merged.set(r.wallet, {
        wallet: r.wallet,
        name: r.name,
        twitter: r.twitter,
        telegram: r.telegram,
        appears_in: { [tf]: { rank, profit_sol: r.profit_sol, wins: r.wins, losses: r.losses } },
        best_tf: tf,
        best_rank: rank,
      });
    } else {
      prev.appears_in[tf] = { rank, profit_sol: r.profit_sol, wins: r.wins, losses: r.losses };
      if (rank < prev.best_rank || (rank === prev.best_rank && tfPriority[tf] > tfPriority[prev.best_tf])) {
        prev.best_rank = rank;
        prev.best_tf = tf;
      }
    }
  });
}

const list = [...merged.values()].sort((a, b) => {
  if (a.best_rank !== b.best_rank) return a.best_rank - b.best_rank;
  return tfPriority[b.best_tf] - tfPriority[a.best_tf];
});

list.forEach((r, i) => (r.outreach_rank = i + 1));

writeFileSync(join(OUT_DIR, "outreach_list.json"), JSON.stringify(list, null, 2));

// CSV — outreach-ready
const csv = ["rank,name,twitter,telegram,wallet,best_tf,best_rank,monthly_pnl_sol,weekly_pnl_sol,daily_pnl_sol,appears_in_count,status,sent_at,note"];
for (const r of list) {
  const safe = (v) => (v == null ? "" : `"${String(v).replace(/"/g, '""')}"`);
  csv.push(
    [
      r.outreach_rank,
      safe(r.name),
      safe(r.twitter),
      safe(r.telegram),
      r.wallet,
      r.best_tf,
      r.best_rank,
      r.appears_in.monthly?.profit_sol.toFixed(2) ?? "",
      r.appears_in.weekly?.profit_sol.toFixed(2) ?? "",
      r.appears_in.daily?.profit_sol.toFixed(2) ?? "",
      Object.keys(r.appears_in).length,
      "", // status — fill manually
      "", // sent_at
      "", // note
    ].join(","),
  );
}
writeFileSync(join(OUT_DIR, "outreach_list.csv"), csv.join("\n"));

const withX = list.filter((r) => r.twitter).length;
const inAll3 = list.filter((r) => Object.keys(r.appears_in).length === 3).length;
console.log(`unified outreach list: ${list.length} unique wallets`);
console.log(`  ${withX} have X handles (${((withX / list.length) * 100).toFixed(0)}%)`);
console.log(`  ${inAll3} appear in ALL 3 timeframes (most stable KOLs)`);
console.log(`  → out/outreach_list.json`);
console.log(`  → out/outreach_list.csv  (open in sheets, fill status/sent_at/note)`);
console.log("");
console.log(`top 15 stable KOLs (in all 3 timeframes, sorted by best rank):`);
const stable = list.filter((r) => Object.keys(r.appears_in).length === 3);
for (const r of stable.slice(0, 15)) {
  const tw = r.twitter ? r.twitter.replace("https://x.com/", "@") : "(no x)";
  const m = r.appears_in.monthly?.profit_sol ?? 0;
  console.log(
    `  ${r.name.padEnd(18)} ${tw.padEnd(22)}  30d:+${m.toFixed(0)} SOL  (best #${r.best_rank} ${r.best_tf})`,
  );
}
