#!/bin/bash
# Downloads the NSE or BSE derivatives bhavcopy for a date range and extracts
# the option and futures rows for one index.
#
#   ./fetch_bhavcopy.sh nifty  2025-12-22 2026-12-17 data
#   ./fetch_bhavcopy.sh sensex 2025-12-22 2026-12-17 data
#
# Both venues publish the same column layout, so one extractor serves both.
# Option output:  tradeDate,expiry,strike,CE|PE,open,high,low,close,settle,underlying,OI,volume
# Futures output: tradeDate,expiry,open,high,low,close,volume
set -u
MKT="${1:?market: nifty | sensex}"; FROM="${2:?from YYYY-MM-DD}"; TO="${3:?to YYYY-MM-DD}"
DIR="${4:-data}"
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

case "$MKT" in
  nifty)  SYM=NIFTY;  BASE="https://nsearchives.nseindia.com/content/fo"
          REF="https://www.nseindia.com/all-reports-derivatives"; ZIPPED=1 ;;
  sensex) SYM=SENSEX; BASE="https://www.bseindia.com/download/BhavCopy/Derivative"
          REF="https://www.bseindia.com/"; ZIPPED=0 ;;
  *) echo "market must be nifty or sensex" >&2; exit 2 ;;
esac

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
mkdir -p "$DIR"
OPT="$DIR/${MKT}opt.csv"; FUT="$DIR/${MKT}fut.csv"
: > "$OPT"; : > "$FUT"
ok=0; miss=0; d="$FROM"

while [[ "$d" < "$TO" || "$d" == "$TO" ]]; do
  if [[ $(date -u -d "$d" +%u) -le 5 ]]; then
    ds=$(date -u -d "$d" +%Y%m%d)
    if [[ $ZIPPED -eq 1 ]]; then
      name="BhavCopy_NSE_FO_0_0_0_${ds}_F_0000.csv.zip"; csv="$TMP/${name%.zip}"
    else
      name="BhavCopy_BSE_FO_0_0_0_${ds}_F_0000.CSV";     csv="$TMP/$name"
    fi
    code=$(curl -sS -m 40 -o "$TMP/$name" -w "%{http_code}" "$BASE/$name" \
             -H "user-agent: $UA" -H "referer: $REF")
    if [[ $ZIPPED -eq 1 ]]; then
      [[ "$code" == "200" ]] && unzip -o -q "$TMP/$name" -d "$TMP" 2>/dev/null
    fi
    if [[ "$code" == "200" ]] && head -1 "$csv" 2>/dev/null | grep -q '^TradDt'; then
      awk -F, -v OFS=, -v S="$SYM" '$8==S && ($13=="CE"||$13=="PE") \
        {print $1,$10,$12,$13,$15,$16,$17,$18,$22,$21,$23,$25}' "$csv" >> "$OPT"
      awk -F, -v OFS=, -v S="$SYM" '$8==S && $5=="IDF" \
        {print $1,$10,$15,$16,$17,$18,$25}' "$csv" >> "$FUT"
      ok=$((ok+1))
    else
      miss=$((miss+1))      # market holiday, or not yet published
    fi
    rm -f "$TMP/$name" "$csv"
  fi
  d=$(date -u -d "$d + 1 day" +%Y-%m-%d)
done
echo "$MKT  days fetched: $ok   skipped: $miss   option rows: $(wc -l < "$OPT")   futures rows: $(wc -l < "$FUT")"
