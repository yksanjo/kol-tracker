#!/usr/bin/env node
// Build a ranked list of "anonymous rich + active" pump.fun wallets.
// Bar: >=500 SOL balance AND >=100 trades in last 30 days.
// Step 1: Bitquery GraphQL → top 500 pump.fun traders by 30d trade count.
// Step 2: Helius getMultipleAccounts → SOL balance for each.
// Step 3: Filter, rank by score, write CSV+MD.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(ROOT, "out");
mkdirSync(OUT_DIR, { recursive: true });

function loadEnv() {
  const env = {};
  for (const p of [join(ROOT, ".env"), `${process.env.HOME}/mirror-deployer/.env.local`]) {
    try {
      const raw = readFileSync(p, "utf8");
      for (const line of raw.split("\n")) {
        const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
        if (m) env[m[1]] ??= m[2].replace(/^["']|["']$/g, "");
      }
    } catch {}
  }
  return env;
}
const env = loadEnv();
const BQ_KEY = env.BITQUERY_API_KEY;
const HELIUS_KEY = env.HELIUS_API_KEY;
if (!BQ_KEY) {
  console.error("BITQUERY_API_KEY missing — add to kol-tracker/.env");
  process.exit(1);
}
if (!HELIUS_KEY) {
  console.error("HELIUS_API_KEY missing — add to kol-tracker/.env (or available via mirror-deployer/.env.local)");
  process.exit(1);
}

const MIN_SOL = Number(process.env.MIN_SOL ?? 100);
const MIN_TRADES = Number(process.env.MIN_TRADES ?? 50);
const FETCH_N = Number(process.env.FETCH_N ?? 500);
const ORDER_BY = process.env.ORDER_BY ?? "volumeUsd"; // "trades" | "volumeUsd"

const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
const till = new Date().toISOString();

console.log(`querying Bitquery: top ${FETCH_N} pump.fun traders by ${ORDER_BY} since ${since.slice(0, 10)}`);

const query = `
query TopPumpTraders($since: DateTime, $till: DateTime, $limit: Int) {
  Solana {
    DEXTradeByTokens(
      orderBy: { descendingByField: "${ORDER_BY}" }
      limit: { count: $limit }
      where: {
        Trade: { Dex: { ProtocolName: { in: ["pump", "pump_amm"] } } }
        Block: { Time: { since: $since, till: $till } }
        Transaction: { Result: { Success: true } }
      }
    ) {
      Trade {
        Account { Owner }
      }
      trades: count
      volumeUsd: sum(of: Trade_Side_AmountInUSD)
      buys: count(if: { Trade: { Side: { Type: { is: buy } } } })
      sells: count(if: { Trade: { Side: { Type: { is: sell } } } })
    }
  }
}`;

const bqRes = await fetch("https://streaming.bitquery.io/eap", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${BQ_KEY}`,
  },
  body: JSON.stringify({
    query,
    variables: { since, till, limit: FETCH_N },
  }),
});
if (!bqRes.ok) {
  const text = await bqRes.text();
  console.error(`Bitquery HTTP ${bqRes.status}:`, text.slice(0, 500));
  process.exit(2);
}
const bqJson = await bqRes.json();
if (bqJson.errors) {
  console.error("Bitquery GraphQL errors:", JSON.stringify(bqJson.errors, null, 2));
  process.exit(3);
}
const rows = bqJson?.data?.Solana?.DEXTradeByTokens ?? [];
console.log(`  → ${rows.length} traders returned`);

if (rows.length === 0) {
  console.error("Empty result — check ProtocolName filter (try 'pump.fun', 'pumpswap', etc.)");
  process.exit(4);
}

// Dedupe by wallet (DEXTradeByTokens may return per-token-per-wallet rows; combine)
const byWallet = new Map();
for (const r of rows) {
  const w = r.Trade?.Account?.Owner;
  if (!w) continue;
  const cur = byWallet.get(w) ?? { wallet: w, trades: 0, volumeUsd: 0, buys: 0, sells: 0 };
  cur.trades += Number(r.trades) || 0;
  cur.volumeUsd += Number(r.volumeUsd) || 0;
  cur.buys += Number(r.buys) || 0;
  cur.sells += Number(r.sells) || 0;
  byWallet.set(w, cur);
}
const traders = [...byWallet.values()].sort((a, b) => b.trades - a.trades);
console.log(`  unique wallets: ${traders.length}`);

// Fetch SOL balances in batches of 100 via Helius getMultipleAccounts
async function fetchBalances(addresses) {
  const out = new Map();
  for (let i = 0; i < addresses.length; i += 100) {
    const slice = addresses.slice(i, i + 100);
    const res = await fetch(`https://mainnet.helius-rpc.com/?api-key=${HELIUS_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getMultipleAccounts",
        params: [slice, { encoding: "base64" }],
      }),
    });
    const j = await res.json();
    if (j.error) {
      console.error("Helius error:", j.error);
      break;
    }
    const accounts = j?.result?.value ?? [];
    accounts.forEach((acc, idx) => {
      const sol = acc?.lamports ? acc.lamports / 1e9 : 0;
      out.set(slice[idx], sol);
    });
    process.stdout.write(`\r  balances: ${Math.min(i + 100, addresses.length)}/${addresses.length}`);
  }
  process.stdout.write("\n");
  return out;
}

console.log(`fetching SOL balances via Helius...`);
const balances = await fetchBalances(traders.map((t) => t.wallet));

const enriched = traders.map((t) => ({
  ...t,
  sol_balance: balances.get(t.wallet) ?? 0,
}));

// Persist the full enriched set so we can re-filter without re-querying Bitquery
writeFileSync(join(OUT_DIR, "traders_all.json"), JSON.stringify(enriched, null, 2));

// Distribution stats
const balDist = enriched.map((t) => t.sol_balance).sort((a, b) => b - a);
const trDist = enriched.map((t) => t.trades).sort((a, b) => b - a);
const pct = (arr, p) => arr[Math.floor((arr.length * p) / 100)] ?? 0;
console.log(
  `\nbalance distribution (SOL): p10=${pct(balDist, 10).toFixed(0)} p25=${pct(balDist, 25).toFixed(0)} p50=${pct(balDist, 50).toFixed(0)} p75=${pct(balDist, 75).toFixed(0)} p90=${pct(balDist, 90).toFixed(0)} max=${balDist[0].toFixed(0)}`,
);
console.log(
  `trades distribution (30d):  p10=${pct(trDist, 10)} p25=${pct(trDist, 25)} p50=${pct(trDist, 50)} p75=${pct(trDist, 75)} p90=${pct(trDist, 90)} max=${trDist[0]}`,
);
console.log();

const whales = enriched
  .filter((t) => t.sol_balance >= MIN_SOL && t.trades >= MIN_TRADES)
  .map((t) => ({
    ...t,
    score: t.sol_balance * Math.log10(t.trades + 1),
  }))
  .sort((a, b) => b.score - a.score);

console.log(
  `\nfilters: >=${MIN_SOL} SOL balance, >=${MIN_TRADES} trades/30d → ${whales.length} whales`,
);

// Write outputs
writeFileSync(join(OUT_DIR, "whales.json"), JSON.stringify(whales, null, 2));

const csvLines = [
  "rank,wallet,sol_balance,trades_30d,buys,sells,volume_usd_30d,score",
  ...whales.map((w, i) =>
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
writeFileSync(join(OUT_DIR, "whales.csv"), csvLines.join("\n"));

const md = [
  `# Anon whale traders — pump.fun, 30d window`,
  "",
  `Filters: SOL balance ≥ ${MIN_SOL}, trades (30d) ≥ ${MIN_TRADES}.`,
  `Score = sol_balance × log10(trades+1) — rewards both richness and activity.`,
  "",
  `**${whales.length} wallets** out of ${traders.length} top traders pulled from Bitquery.`,
  "",
  `| # | Wallet | SOL | Trades | Buys | Sells | Vol USD (30d) | Score |`,
  `|---|--------|-----|--------|------|-------|---------------|-------|`,
  ...whales
    .slice(0, 100)
    .map(
      (w, i) =>
        `| ${i + 1} | [\`${w.wallet.slice(0, 4)}…${w.wallet.slice(-4)}\`](https://solscan.io/account/${w.wallet}) | ${w.sol_balance.toFixed(0)} | ${w.trades} | ${w.buys} | ${w.sells} | $${(w.volumeUsd / 1000).toFixed(0)}k | ${w.score.toFixed(0)} |`,
    ),
].join("\n");
writeFileSync(join(OUT_DIR, "whales.md"), md);

console.log(`  → out/whales.json (${whales.length} rows)`);
console.log(`  → out/whales.csv`);
console.log(`  → out/whales.md (top 100)`);
console.log();
console.log(`top 10:`);
for (const w of whales.slice(0, 10)) {
  console.log(
    `  ${w.wallet.slice(0, 6)}…${w.wallet.slice(-4)}  ${String(w.sol_balance.toFixed(0)).padStart(6)} SOL   ${String(w.trades).padStart(5)} trades   $${(w.volumeUsd / 1000).toFixed(0)}k vol`,
  );
}
