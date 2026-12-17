#!/bin/bash
# Downloads NSE F&O bhavcopy for a date range and extracts NIFTY option rows.
# Output columns: tradeDate,expiry,strike,CE|PE,open,high,low,close,settle,underlying,OI,volume
# Usage: ./fetch_bhavcopy.sh 2025-12-15 2026-12-17 data/niftyopt.csv
set -u
FROM="${1:?from date YYYY-MM-DD}"; TO="${2:?to date YYYY-MM-DD}"; OUT="${3:-data/niftyopt.csv}"
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
mkdir -p "$(dirname "$OUT")"; : > "$OUT"
ok=0; miss=0; d="$FROM"
while [[ "$d" < "$TO" || "$d" == "$TO" ]]; do
  dow=$(date -u -d "$d" +%u)
  if [[ $dow -le 5 ]]; then
    ds=$(date -u -d "$d" +%Y%m%d)
    f="BhavCopy_NSE_FO_0_0_0_${ds}_F_0000.csv.zip"
    code=$(curl -sS -m 30 -o "$TMP/$f" -w "%{http_code}" \
      "https://nsearchives.nseindia.com/content/fo/$f" \
      -H "user-agent: $UA" -H "referer: https://www.nseindia.com/all-reports-derivatives")
    if [[ "$code" == "200" && $(stat -c%s "$TMP/$f") -gt 50000 ]]; then
      unzip -o -q "$TMP/$f" -d "$TMP" 2>/dev/null
      awk -F, -v OFS=, '$8=="NIFTY" && ($13=="CE"||$13=="PE") \
        {print $1,$10,$12,$13,$15,$16,$17,$18,$22,$21,$23,$25}' \
        "$TMP/${f%.zip}" >> "$OUT"
      ok=$((ok+1)); rm -f "$TMP/${f%.zip}"
    else
      miss=$((miss+1))      # market holiday or not yet published
    fi
    rm -f "$TMP/$f"
  fi
  d=$(date -u -d "$d + 1 day" +%Y-%m-%d)
done
echo "days fetched: $ok   skipped (holiday/missing): $miss   rows: $(wc -l < "$OUT")"
