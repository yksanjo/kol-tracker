#!/usr/bin/env node
// Re-filter the saved trader set without re-querying Bitquery.
// Usage: node filter.mjs [min_sol] [min_trades] [output_label]
//   defaults: 100 SOL, 200 trades, "filtered"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(ROOT, "out");
mkdirSync(OUT_DIR, { recursive: true });

const MIN_SOL = Number(process.argv[2] ?? 100);
const MIN_TRADES = Number(process.argv[3] ?? 200);
const LABEL = process.argv[4] ?? "filtered";

let all;
try {
  all = JSON.parse(readFileSync(join(OUT_DIR, "traders_all.json"), "utf8"));
} catch {
  console.error("Run whales.mjs once first to produce traders_all.json");
  process.exit(1);
}

const matched = all
  .filter((t) => t.sol_balance >= MIN_SOL && t.trades >= MIN_TRADES)
  .map((t) => ({ ...t, score: t.sol_balance * Math.log10(t.trades + 1) }))
  .sort((a, b) => b.score - a.score);

console.log(`filters: SOL≥${MIN_SOL}, trades≥${MIN_TRADES} → ${matched.length} of ${all.length}`);

writeFileSync(join(OUT_DIR, `${LABEL}.json`), JSON.stringify(matched, null, 2));

const csvLines = [
  "rank,wallet,sol_balance,trades_30d,buys,sells,volume_usd_30d,score",
  ...matched.map((w, i) =>
    [
      i + 1,
      w.wallet,
      w.sol_balance.toFixed(2),
      w.trades,
      w.buys,
      w.sells,
      w.volumeUsd.toFixed(0),
      w.score.toFixed(1),
    ].join(","),
  ),
];
writeFileSync(join(OUT_DIR, `${LABEL}.csv`), csvLines.join("\n"));

console.log(`  → out/${LABEL}.json`);
console.log(`  → out/${LABEL}.csv`);
console.log(`\ntop 15:`);
for (const w of matched.slice(0, 15)) {
  console.log(
    `  ${w.wallet.slice(0, 6)}…${w.wallet.slice(-4)}  ${String(w.sol_balance.toFixed(0)).padStart(6)} SOL  ${String(w.trades).padStart(6)} trades  $${(w.volumeUsd / 1000).toFixed(0)}k`,
  );
}
