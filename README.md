# kol-tracker

Snapshots Kolscan's pump.fun KOL leaderboard (top 50 × daily / 7d / 30d), captures
realized PnL + X/Telegram handles, and produces a deduped outreach list.

Built 2026-05-21 as input to $SOAG ecosystem KOL outreach.

## How it works

Kolscan's `/leaderboard` page server-renders all three timeframes (daily =
last 24h, weekly = 7d, monthly = 30d) into a single SSR payload. We pull the
HTML, extract the `initLeaderboard` array from the streaming RSC chunks, and
bucket by `timeframe` (1 / 7 / 30 → daily / weekly / monthly).

No API keys, no scraping libraries, no JS runtime needed beyond Node 18+'s
built-in `fetch`.

## Quick start

```bash
node snapshot.mjs              # capture all 3 timeframes → snapshots/<utc>.json
node rank.mjs monthly          # ranked 30d table → out/kols_monthly.{json,csv,md}
node rank.mjs weekly           # same for 7d
node rank.mjs daily            # same for 24h
node outreach.mjs              # deduped union across timeframes → out/outreach_list.{json,csv}
```

`outreach_list.csv` is the file to open in Sheets — it has empty `status` /
`sent_at` / `note` columns ready to fill as you work the list.

## Daily snapshot cron

Set up under launchd (Mac) so it survives reboots:

```bash
# Edit and load:
cat > ~/Library/LaunchAgents/com.yoshi.kol-tracker.plist <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.yoshi.kol-tracker</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>-lc</string>
    <string>cd $HOME/kol-tracker && /opt/homebrew/bin/node snapshot.mjs >> $HOME/kol-tracker/cron.log 2>&1</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
  <key>RunAtLoad</key><false/>
</dict>
</plist>
EOF
launchctl load ~/Library/LaunchAgents/com.yoshi.kol-tracker.plist
```

Fires daily at 09:00 JST. Confirm Node path with `which node` and swap if not
`/usr/local/bin/node`.

Or run on the Pi (yojinbot@100.109.137.47) — more reliable. Copy the dir over
and use crontab:

```
0 0 * * * cd ~/kol-tracker && node snapshot.mjs >> cron.log 2>&1
```

## What's in the data

Each snapshot is one JSON file: `{daily: [...], weekly: [...], monthly: [...]}`
with 50 entries per timeframe. Each entry:

```json
{
  "rank": 1,
  "wallet": "CyaE1Vxv...JHga54o",
  "name": "Cented",
  "twitter": "https://x.com/Cented7",
  "telegram": null,
  "profit_sol": 4603.7,
  "wins": 2610,
  "losses": 2455
}
```

`outreach.mjs` produces the deduped union (~89 unique wallets, ~100% with X
handles), and flags the ones that appear in **all 3 timeframes** — those are
the most stable, highest-signal outreach targets (~20 wallets).

## Outreach notes (read before DMing)

- X DM limits: ~50/day Premium, ~20/day free. Mass identical token shills get
  reported by the 3rd recipient.
- Lead with utility (mirror-deployer reputation feed, Holder Hunt, gmem
  alpha), not the token. $SOAG belongs in the P.S., not the headline.
- Top 20 stable KOLs first (warmest leads), then expand to rank 21-89 if
  conversion is non-zero.
- Tier-A treatment for top 10: reply substantively to 2-3 of their tweets
  over a week before DMing. Higher friction, much higher conversion.
- Track status in `out/outreach_list.csv` so re-runs of `outreach.mjs` don't
  clobber your progress (the CSV gets regenerated — copy it before re-running,
  or branch to `out/outreach_list_v2.csv` for new snapshots).
