# MTTP — $1,000 Live Playbook (manual execution)

A hand-executable version of the Multi-Timeframe Trend Pullback strategy (MTTP V1),
adapted for a $1,000 account. Treat this as a **live experiment**, not a proven system:
the edge has not been backtested. The goal of the first 50 trades is to collect data,
not to make money.

> Not financial advice. You can lose the entire amount you put at risk.

---

## 0. Hard rules (read before every session)

| Rule | Limit |
|---|---|
| Account kill switch | Stop trading at **$800**. Review before adding any money. |
| Daily stop | **2 losing trades** or **−$30**, whichever comes first, then you're done for the day |
| Trades per day | Max **3** |
| Open positions | Max **1** at a time |
| Overnight | **Never.** Flat by 3:30 PM ET |
| Averaging down / widening stops / revenge trades | **Never** |
| Scaling up | Not before **50 logged trades** with positive net P/L |
| 0DTE out-of-the-money options | **Never** |

If you break a rule, log it as a rule break even if the trade won.

---

## 1. Account setup

- **Cash account:** no pattern-day-trader limit, but sale proceeds settle the next day.
  Buying with unsettled money and selling the same day can cause a good-faith violation. Keep it simple:
  **use at most ~$300 of settled cash per trade** so 3 trades/day fit inside $1,000.
- **Margin account under $25k:** check whether the pattern-day-trader rule applies to you.
  It has historically allowed only **3 day trades per rolling 5 business days**.
- Enable fractional shares (Mode A) and/or options level that allows spreads (Mode B).

---

## 2. Choose your mode

### Mode A — SPY fractional shares (default for the first 30 trades)
- Buy (CALL setup) or short/skip (PUT setup). If you can't short, **trade only CALL setups**,
  or use Mode B for PUT setups.
- Position size: **$300 max** (≈0.4–0.5 SPY shares).
- P/L per trade will be small (cents to a few dollars). That's intended: you're testing the
  signal with real fills at near-zero risk.

### Mode B — $1-wide 1DTE debit spread (after 30 Mode A trades)
- CALL setup: **buy** the slightly ITM call (delta ≈ 0.55–0.65), **sell** the call $1 higher.
- PUT setup: **buy** the slightly ITM put, **sell** the put $1 lower.
- Expiration: **next trading day** (1DTE). Never same-day.
- Cost is your max loss; expect roughly **$45–70**. Skip if the debit is > $70.
- **1 spread only.** Limit order at mid; if not filled in 30 seconds, cancel. Don't chase.
- Skip if either leg's bid-ask spread is wider than $0.05.

---

## 3. Chart setup

Use a charting platform that supports all indicators below (e.g. TradingView, thinkorswim,
Webull; some free plans limit indicators per chart). Underlying: **SPY**. Regular-session
candles only.

| Chart | Indicators |
|---|---|
| 30-min | EMA 9, EMA 21 |
| 15-min | EMA 9, EMA 21, EMA 50, RSI 14 |
| 5-min | EMA 9, EMA 21, VWAP (session), RSI 14, ADX/DMI 14, ATR 14, volume + 20-bar volume MA |
| 1-min | EMA 9, EMA 21, VWAP (session), RSI 14, ATR 14, volume + 20-bar volume MA |

"Slope up" = the value now is higher than it was 3 completed candles ago.
Only judge **closed** candles.

---

## 4. Pre-market (before 9:30 AM ET)

1. Check the economic calendar (CPI, PPI, jobs, FOMC, ISM, JOLTS, retail sales, Fed speakers).
   - **FOMC day or CPI/jobs day:** no trading.
   - Other high-impact release: no entries from 15 min before to 15 min after it.
2. Mark on the 5-min chart:
   - Prior-day high, low, close
   - (After 9:45) 15-min opening-range high and low
3. Write today's status in your log: account balance, losses so far = 0.

---

## 5. Entry window

- **10:00–11:30 AM ET only.** Nothing before 10:00.
- If 10:00 has a scheduled release, the window starts 10:15.

---

## 6. CALL checklist (all must be YES)

**A. Higher-timeframe trend**
- [ ] 30-min: EMA9 > EMA21, EMA21 sloping up, close > EMA21
- [ ] 15-min: EMA9 > EMA21 > EMA50, EMA21 sloping up, close > EMA21, RSI ≥ 50

**B. 5-min confirmation**
- [ ] Close above VWAP, and VWAP sloping up
- [ ] EMA9 > EMA21, EMA21 sloping up
- [ ] ADX ≥ 25 and +DI > −DI
- [ ] RSI between 55 and 75
- [ ] Price no more than 2 × ATR(5m) above VWAP
- [ ] Price has **not** crossed VWAP 3+ times in the last 30 minutes

**C. 1-min pullback (2–8 candles)**
- [ ] Price dips to or below the 1-min EMA9, with at least one candle closing below it
- [ ] 1-min EMA9 touches or dips below EMA21 during the pullback
- [ ] No candle closes below VWAP or below the 5-min EMA21
- [ ] Pullback volume is lighter than the 3 candles before it
- [ ] **Write down the pullback high and pullback low**

**D. Trigger (within the next 3 closed 1-min candles)**
- [ ] 1-min EMA9 crosses back above EMA21
- [ ] 1-min RSI crosses above 50
- [ ] A green candle **closes above the pullback high**, in the top 30% of its range
- [ ] Breakout candle volume ≥ 1.5 × its 20-bar volume average
- [ ] Breakout candle range ≤ 2 × ATR(1m) (no giant candle)
- [ ] Price is no more than 0.75 × ATR(1m) above the pullback high (don't chase)
- [ ] Section A is still true

**E. Room to target**
- Stop distance (R) = entry − (pullback low − 0.1 × ATR(1m))
- Target = entry + 1R
- [ ] No prior-day high/low, opening-range level, or 5-min swing high sits between entry and target

If D isn't complete within 3 candles: **setup is dead.** Wait for a new one.

---

## 7. PUT checklist (mirror image)

**A.** 30-min: EMA9 < EMA21, EMA21 sloping down, close < EMA21.
15-min: EMA9 < EMA21 < EMA50, EMA21 sloping down, close < EMA21, RSI ≤ 50.

**B.** 5-min: close below VWAP, VWAP sloping down; EMA9 < EMA21, EMA21 sloping down;
ADX ≥ 25 and −DI > +DI; RSI between 25 and 45; price no more than 2 × ATR below VWAP;
fewer than 3 VWAP crosses in 30 min.

**C.** 1-min bounce of 2–8 candles up to/above EMA9 (one close above it), EMA9 touches or
rises above EMA21, no close above VWAP or the 5-min EMA21, lighter volume.
Record pullback high and low.

**D.** Within 3 candles: EMA9 crosses below EMA21, RSI crosses below 50, a red candle
closes **below the pullback low** in the bottom 30% of its range, volume ≥ 1.5× average,
range ≤ 2 × ATR(1m), no more than 0.75 × ATR(1m) below the pullback low.

**E.** Stop = pullback high + 0.1 × ATR(1m). Target = entry − 1R. No support level in the way.

---

## 8. Exits — whichever comes first

Watch **SPY price**, not the option price.

1. **Target:** SPY reaches entry ± 1R → close everything.
2. **Technical stop:** SPY trades through the stop level → close immediately at market
   (Mode A) or at the bid (Mode B). Don't wait for a candle close.
3. **Time stop:** **15 minutes** after entry → close, win or lose.
4. **VWAP violation:** a 5-min candle closes on the wrong side of VWAP → close.
5. **News:** close before any scheduled release.
6. **3:30 PM ET:** close everything.

Never move the stop further away. Never hold "to get back to even."

---

## 9. Trade log (fill in every trade)

| # | Date | Time in | Time out | CALL/PUT | Mode | Entry | Stop | Target | Exit | Exit reason | Net P/L $ | R multiple | Rule break? | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | target / stop / time / VWAP / news / close | | | Y/N | |

Also log **setups you saw but skipped** (and why), plus days with **no setup**. That shows
you how often the signal actually fires.

---

## 10. Review checkpoints

**After 30 trades (Mode A):**
- Win rate, average win, average loss, total net P/L, expectancy per trade (net P/L ÷ trades)
- Count of each exit reason. Mostly time stops means the signal has no follow-through.
- **Expectancy ≤ 0 →** stop. Don't move to Mode B. Re-examine the rules.
- **Expectancy > 0 →** move to Mode B with 1 spread.

**After 50 total trades:**
- Still positive net, max drawdown < 15%, and zero rule breaks in the last 20 trades?
  Then you can consider continuing. Otherwise stop and go back to paper trading.
- 50 trades is still a small sample. Positive results may be luck. Don't increase size
  meaningfully until you have 100+.

---

## 11. Known limitations of this manual version

- Relative volume uses "vs 20-bar average" instead of "vs same time of day over 20 sessions."
- Early-session ATR/ADX include the overnight gap, so they can read high around 10:00.
- Targets use 1R on the underlying instead of the original 7.5% premium target.
- The strategy has **not** been backtested. Nothing here implies a win probability.
