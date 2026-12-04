# STRATEGY.md — BTC Ledger: RSI Dip-Buyer with a Trend Gate

## The game, as the rules set it

The bot starts with 1 BTC of paper money and may hold any mix of ETH, SOL
and RAY against BTC, over 288 fifteen-minute steps (3 days). Every trade
pays 0.3% and must be at least 20% of total holdings; buys and sells fill at
the next candle's open. The score is the final BTC times one minus the worst
drawdown of the equity curve: `score = F × (1 − D)`. Two facts drive every
choice below:

1. **Drawdown is a multiplier, not a footnote.** A 10% drawdown costs 10%
   of the score no matter how the bot finishes. A strategy that gains 8%
   with a 12% drawdown scores ~0.95 — worse than holding BTC. Shallow
   drawdowns matter as much as gains.
2. **Fees punish churn.** Each round trip costs 0.6%. A strategy that
   trades 400 times (like the kit's momentum baseline) pays for itself many
   times over in fees alone, before any whipsaw loss.

## The rule

For each asset, independently, on each candle line:

- **Buy 30% of total holdings** when RSI(14) < 30 **and** the asset's
  24-candle (6-hour) return is above −1%.
- **Sell 100% of the position** when RSI(14) > 70.
- Otherwise hold.

RSI(14) is the plain mean-gain / mean-loss over the last 14 one-candle
changes (no Wilder smoothing). The 24-candle return is the plain
`close / close-24 − 1`. Both use only closes the bot has already seen.

## Why each piece is there

- **RSI < 30 buys the dip.** In a 3-day window the BTC-quoted prices
  mean-revert around a slow drift: a 15-minute candle that has fallen hard
  for 3.5 hours usually bounces within the next few candles. Buying that
  oversold print, and exiting when the bounce exhausts itself (RSI > 70),
  is a short, small, repeatable trade.
- **The −1% / 24-candle gate keeps the bot out of downtrends.** A dip
  inside an uptrend and the start of a downtrend look identical on the RSI
  alone. The gate asks a second question: has this asset actually fallen
  more than 1% over the last 6 hours? If yes, the "dip" is a trend, and the
  bot stays in BTC. This is the single most valuable line in the bot: the
  ungated RSI rule scores 1.023 on the practice window but 0.894 on a
  mirror-image downtrend; the gated version scores 1.013 and 1.009.
- **30% sizing, not 100%.** Three assets, one BTC balance. A 30% buy leaves
  room for a second asset's dip the same day and caps the damage of any
  one bad entry. Larger sizes (40–50%) raised the practice score slightly
  but deepened the worst drawdown in the mirror window by more.
- **Sell 100% on RSI > 70.** Partial exits add trades and fees without
  adding edge; the bounce is over when momentum is exhausted, so the whole
  position goes. No stop-loss: a 1.5% stop was tested and made the mirror
  window *worse* (0.855 vs 0.894) by churning sells into re-buys; the
  trend gate, not a stop, is the downtrend protection. No take-profit
  either: the RSI exit already takes the profit.
- **No trade in the last steps is not needed.** A buy late in the window
  still fills and is closed at the end at the latest close; the tested
  no-buy-last-4-steps variant changed nothing, so it was left out.

## How the bot tracks itself

The bot never sees its balance — it rebuilds it. It replicates the
replay's arithmetic exactly with `BigInt`: a buy spends
`floor(E × 30 / 100)` where E is BTC plus positions at latest closes; a
sell's quantity is floored at the latest close and capped at the position;
fills happen at the next candle's open with the 0.3% fee; an order whose
asset has no candle at the next step is treated as rejected. Buys waiting
to fill reserve their spend, so two buys in one step can never over-commit
the BTC balance. The one approximation: fills of other assets decided
earlier in the same step are only seen when those assets' own lines
arrive, so the equity used for sizing is off by at most one step's fills
(a 0.3% fee plus one candle of mark movement). The backtests ran this
exact same tracking, so the reported scores already include that effect.

## The tournament that picked it

Twenty candidate strategies were backtested on the kit's practice window
(2026-12-01 → 2026-12-04, 288 steps) with the kit's own replay
arithmetic, plus a mirror-image inverted window (a downtrend of the same
magnitude) and both halves of each, to check the winner was not an
uptrend artifact. Candidates: hold, kit momentum, SMA trends (12/24/48),
EMA crossovers, mean reversion, Donchian breakouts, RSI (several
parameterisations), rotation, dip-buying, trailing-stop momentum,
Bollinger bands, buy-and-hold-best, multi-candle momentum, regime
switching, volatility-scaled sizing, and RSI with trend gates.

Headline results on the full practice window (score, final, worst
drawdown, trades):

| Candidate | Score | Final | Drawdown | Trades |
|---|---|---|---|---|
| Buy-and-hold best asset, 100% | 1.0598 | 1.0801 | 1.88% | 1 |
| RSI(14) 30/70, 30%, no gate | 1.0230 | 1.0319 | 0.86% | 17 |
| Bollinger 20/2, 30% | 1.0165 | 1.0277 | 1.09% | 26 |
| **RSI(14) 30/70 + 24-candle gate −1% (champion)** | **1.0127** | **1.0214** | **0.86%** | **11** |
| Mean reversion vs SMA(24) | 1.0040 | 1.0167 | 1.25% | 26 |
| Kit momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |
| Trailing-stop momentum | 0.5266 | 0.7257 | 27.43% | 308 |

The finalists then played a round-robin pairwise tournament across all
six windows (full, mirror, and each half). The champion won 4 of its 5
matches (beating the 48-candle-gate variants 5–1 and 4–1, Bollinger 4–2,
and buy-and-hold 4–2; tying the ungated RSI 3–3) and had the best average
score across windows (1.0046) with the best worst case (0.9914 — it never
scored below 0.991 in any of the six windows). Buy-and-hold won the
practice window outright (1.0598) but collapsed to 0.7719 on the mirror
window and won 0 matches: it is a coin flip on the final window's
direction, so it was rejected. Momentum and trend-following lost every
match that mattered: they whipsaw, pay the fee dozens of times, and their
drawdowns (7–27%) destroy the score even when they finish ahead.

## Verified behaviour of the shipped bot

The shipped `main.ts` was run over the real stdin/stdout protocol and
scored with the kit's own replay, reproducing the backtest exactly:

- Practice window: score **1.0127**, final **1.0214 BTC**, worst drawdown
  **0.86%**, 11 filled trades, 0 rejected orders.
- Mirror-image downtrend: score **1.0085**, final **1.0121 BTC**, worst
  drawdown **0.36%**, 8 filled trades, 0 rejected orders.
- Two runs on the same candles give byte-identical answers; exit code 0;
  no stderr output.

## Risks and honest limits

- The final window (2026-12-11 → 2026-12-14) is a different 3 days. The
  champion was picked for consistency across regimes, not for the highest
  single-window score, but a flat window with no RSI<30 prints would leave
  it nearly untraded (it still makes at least one trade on any window that
  resembles the practice one).
- All three assets trend together against BTC, so diversification is thin:
  in a broad alt sell-off the gate keeps the bot in BTC, which is the
  intended behaviour, but it also means the upside is capped at a few
  percent per window.
- The bot's edge is small (about +1–2% per window before drawdown). That
  is the honest scale of a 3-day, fee-paying, drawdown-penalised game.
