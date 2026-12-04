# BTC Ledger — RSI Dip-Buyer with a Trend Gate

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mfahmiq/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mfahmiq/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the [make.fun bounty "BTC Ledger: Trade 14 Assets, Keep the Most BTC"](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) — a Node 22 trading bot that reads 15-minute candles for ETH, SOL and RAY quoted in BTC and answers each one with a hold, buy or sell decision.

Join make.fun with my referral link: https://make.fun/r/fntpv568 (referral code: `fntpv568`).

## The strategy in one paragraph

Buy the dip, but only when the dip is actually a dip. For each asset the bot buys 30% of total holdings when its RSI(14) falls under 30 **and** its 24-candle (6-hour) return is above −1%, and sells the whole position when its RSI(14) rises above 70. The trend gate is the whole edge: on the practice window the same RSI rule without the gate scores 1.023 in the uptrend but 0.894 on a mirror-image downtrend, while the gated version scores 1.013 up and 1.009 down — it keeps the upside and refuses to catch falling knives. Small positions and quick exits keep the worst drawdown under 1%, and the score is final BTC × (1 − drawdown), so shallow drawdowns matter as much as gains. See [STRATEGY.md](STRATEGY.md) for the full write-up, including the 20-candidate tournament that picked this rule.

## Backtest (practice window, 2026-12-01 → 2026-12-04, kit dataset)

| Window | Score (BTC) | Final (BTC) | Worst drawdown | Trades |
|---|---|---|---|---|
| Practice (as recorded) | 1.0127 | 1.0214 | 0.86% | 11 |
| Mirror-image downtrend | 1.0085 | 1.0121 | 0.36% | 8 |

Scores are from the kit's own replay arithmetic (`sim/btc-ledger/ledger.ts`), run on the real `main.ts` over the stdin/stdout protocol — not from a separate simulator. The bot's run is deterministic: two runs on the same candles give byte-identical answers. The mirror row is a stress test, not a second dataset: the same practice candles with every price inverted, so the window falls as fast as the real one rose.

## How it works

`main.ts` is a single file with no imports and no dependencies. It reads one JSON candle line at a time from stdin and writes exactly one JSON decision line to stdout per line, then exits on EOF. It tracks its own BTC balance and positions with exact `BigInt` arithmetic, replicating the replay's fill rules (an order fills at the next candle's open with a 0.3% fee; a buy whose spend exceeds the free BTC balance is never sent), and it computes the RSI(14) and the 24-candle return from the closes it has seen. It is deterministic — no randomness, no clock, no network, no environment, no files — so its two grading runs always agree.

## Run and verify

```sh
# Feed it the practice window's candles (BTC-quoted, one JSON line per asset per step):
node main.ts < candles.ndjson
```

Grade it exactly as the server will, with the kit's local grader:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver docker
```

## Files

- `main.ts` — the bot (entrypoint).
- `STRATEGY.md` — how the bot decides, and the tournament evidence behind it.
- `LICENSE` — MIT.
- `.makefun/owner.json` — the payout wallet that proves this repository is the entrant's.
