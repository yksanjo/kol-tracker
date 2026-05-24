#!/usr/bin/env node
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SNAP_DIR = join(ROOT, "snapshots");
const URL = "https://kolscan.io/leaderboard";

mkdirSync(SNAP_DIR, { recursive: true });

const res = await fetch(URL, {
  headers: {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    Accept: "text/html",
  },
});
if (!res.ok) {
  console.error(`fetch failed: HTTP ${res.status}`);
  process.exit(1);
}
const html = await res.text();

const pushes = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map(
  (m) => m[1],
);
const combined = pushes.join("").replace(/\\(.)/g, (_, c) => {
  if (c === "n") return "\n";
  if (c === "t") return "\t";
  if (c === "r") return "\r";
  if (c === '"') return '"';
  if (c === "\\") return "\\";
  return c;
});

const marker = '"initLeaderboard":';
const start = combined.indexOf(marker);
if (start < 0) {
  console.error("initLeaderboard not found in payload");
  process.exit(2);
}
let i = combined.indexOf("[", start);
let depth = 0;
let end = -1;
for (let p = i; p < combined.length; p++) {
  const ch = combined[p];
  if (ch === "[") depth++;
  else if (ch === "]") {
    depth--;
    if (depth === 0) {
      end = p + 1;
      break;
    }
  }
}
if (end < 0) {
  console.error("could not find end of leaderboard array");
  process.exit(3);
}
const arrText = combined.slice(i, end);

let board;
try {
  board = JSON.parse(arrText);
} catch (e) {
  console.error("JSON parse failed:", e.message);
  writeFileSync(join(SNAP_DIR, "_raw_fail.txt"), arrText);
  process.exit(4);
}

const buckets = { daily: [], weekly: [], monthly: [] };
const tfMap = { 1: "daily", 7: "weekly", 30: "monthly" };
for (const r of board) {
  const tf = tfMap[r.timeframe];
  if (!tf) continue;
  buckets[tf].push({
    rank: buckets[tf].length + 1,
    wallet: r.wallet_address,
    name: r.name,
    twitter: r.twitter,
    telegram: r.telegram,
    profit_sol: r.profit,
    wins: r.wins,
    losses: r.losses,
  });
}

const now = new Date();
const stamp =
  now.getUTCFullYear() +
  "-" +
  String(now.getUTCMonth() + 1).padStart(2, "0") +
  "-" +
  String(now.getUTCDate()).padStart(2, "0") +
  "_" +
  String(now.getUTCHours()).padStart(2, "0") +
  String(now.getUTCMinutes()).padStart(2, "0") +
  "Z";

const out = {
  fetched_at: now.toISOString(),
  counts: {
    daily: buckets.daily.length,
    weekly: buckets.weekly.length,
    monthly: buckets.monthly.length,
  },
  daily: buckets.daily,
  weekly: buckets.weekly,
  monthly: buckets.monthly,
};

const outPath = join(SNAP_DIR, `${stamp}.json`);
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`saved → ${outPath}`);
console.log(
  `  daily:${out.counts.daily}  weekly:${out.counts.weekly}  monthly:${out.counts.monthly}`,
);
for (const tf of ["daily", "weekly", "monthly"]) {
  const top = buckets[tf].slice(0, 3);
  console.log(
    `  ${tf} top 3: ${top.map((e) => `${e.name} (+${e.profit_sol.toFixed(1)} SOL)`).join(", ")}`,
  );
}
