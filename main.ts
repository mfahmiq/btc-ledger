// BTC Ledger bot: RSI(14) dip-buying with a 6-hour trend gate.
//
// Strategy (see STRATEGY.md for the full write-up and the tournament that
// picked it): for each asset, buy 30% of total holdings when its RSI(14)
// drops under 30 while its 24-candle (6-hour) return is above -1%, and sell
// the whole position when its RSI(14) rises above 70. The trend gate keeps
// the bot in BTC through sustained downtrends; without it the same RSI rule
// loses ~11% on a mirror-image downtrend. Positions are small and exits are
// quick, so the worst drawdown stays under ~1% on the practice window.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…",
//     "close":"…","volume":"0"} — prices are decimal integer strings in pBTC
//     per whole unit; one line per asset per 15-minute step, in the order
//     ETH, SOL, RAY. Volume is always "0".
//   - Out: exactly one decision per input line, for that line's asset:
//     {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     with N a whole number from 20 to 100. Anything else counts as a hold.
//   - Read lines until end of input, then exit. Nothing else is written.
//
// What it keeps of the rules, as far as its own decisions need:
//   - An order decided on an asset's line fills at the open of that asset's
//     next candle, the next step (t + 15 minutes). So when the asset's next
//     line closes at exactly t + 15 minutes the order filled: a buy leaves
//     it holding, a sell of 100% leaves it holding none. When the next line
//     is later (the asset had no candle at the next step) the order was
//     rejected and nothing changed. An order on the last step never fills.
//   - It tracks its own BTC balance and positions exactly, replicating the
//     replay's arithmetic with BigInt (the same integer rules: a buy spends
//     floor(E * pct / 100) with a 0.3% fee, a sell's quantity is floored at
//     the latest close and capped at the position). That keeps its pct
//     sizing honest and avoids orders the replay would reject for
//     insufficient BTC. Buys still waiting to fill reserve their spend, so
//     two buys in one step can never over-commit the BTC balance.
//   - Fills of other assets decided earlier in the same step are only seen
//     when those assets' own lines arrive; the equity used for sizing is
//     therefore off by at most one step's fills, which are small (a 0.3%
//     fee plus one candle of mark movement). The backtests that picked this
//     strategy ran this exact same tracking, so the numbers already include
//     that effect.
//   - Signals use floating-point ratios of the exact integer closes. The
//     RSI is the plain mean-gain / mean-loss over the last 14 one-candle
//     changes (no Wilder smoothing); the gate is the plain 24-candle return.
//     Both are deterministic: no randomness, no clock, no network, no
//     environment, no files. The same candles always give the same answers.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts`
// with this directory mounted at /bot. One file, no import, erasable
// TypeScript (Node 22 runs it as it is). Lines are split on "\n" alone,
// never on a lone "\r"; every line read is answered, an empty one or one it
// cannot read with a hold.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;
const BUY_PCT = 30;
const SELL_PCT = 100;
const RSI_N = 14;
const RSI_BUY = 30;
const RSI_SELL = 70;
const GATE_N = 24;
const GATE_MIN_RETURN = -0.01;
const HOLD = { action: 'hold' } as const;

/** One asset's view: its position, latest close, close history, and the order decided on its last line. */
interface AssetView {
  qty: bigint;
  latest: bigint;
  closes: number[];
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
}

const views = new Map<string, AssetView>();
let btc = PBTC;

/** Total holdings E: the BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const v of views.values()) {
    if (v.qty > 0n) e += (v.qty * v.latest) / PBTC;
  }
  return e;
}

/** RSI(14) over the last 14 one-candle changes of `closes` (plain means, no smoothing). */
function rsi(closes: number[]): number {
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - RSI_N; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gains += d;
    else losses -= d;
  }
  const rs = losses === 0 ? 100 : gains / losses;
  return 100 - 100 / (1 + rs);
}

/** The 24-candle return of `closes`, or null while fewer than 25 closes are known. */
function return24(closes: number[]): number | null {
  if (closes.length <= GATE_N) return null;
  return closes[closes.length - 1]! / closes[closes.length - 1 - GATE_N]! - 1;
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, a price that is not a U64 decimal of at most 20 digits)
 * is answered hold, so it stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close) ||
    open === '0' ||
    close === '0'
  ) {
    // A zero price would divide by zero in the fill arithmetic below; the
    // replay never sends one (its own candles must be above 0), so treat
    // it as an unreadable line and hold.
    return HOLD;
  }
  let v = views.get(asset);
  if (v === undefined) views.set(asset, (v = { qty: 0n, latest: 0n, closes: [], pending: null }));

  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step; otherwise it was rejected.
  const p = v.pending;
  if (p !== null) {
    if ((t as number) === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const q = (((p.amount * FEE_NUM) / FEE_DEN) * PBTC) / BigInt(open);
        if (q > 0n) {
          btc -= p.amount;
          v.qty += q;
        }
      } else {
        const gross = (p.amount * BigInt(open)) / PBTC;
        btc += (gross * FEE_NUM) / FEE_DEN;
        v.qty -= p.amount;
      }
    }
    v.pending = null;
  }
  v.latest = BigInt(close);
  v.closes.push(Number(close));

  const held = v.qty > 0n;
  if (v.closes.length < RSI_N + 1) return HOLD;
  const r = rsi(v.closes);

  if (held) {
    // Sell the whole position once the bounce has run its course.
    if (r > RSI_SELL) {
      const e = equity();
      const want = (e * BigInt(SELL_PCT)) / 100n;
      let q = (want * PBTC) / v.latest;
      if (q === 0n) return HOLD;
      if (q >= v.qty) q = v.qty;
      v.pending = { side: 'sell', amount: q, t: t as number };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Buy the dip, but only while the 6-hour trend is not clearly down: a
  // 24-candle return under -1% means the dip is a downtrend, not a dip.
  if (r < RSI_BUY) {
    const ret = return24(v.closes);
    if (ret === null || ret > GATE_MIN_RETURN) {
      const e = equity();
      const spend = (e * BigInt(BUY_PCT)) / 100n;
      let reserved = 0n;
      for (const w of views.values()) {
        if (w.pending !== null && w.pending.side === 'buy') reserved += w.pending.amount;
      }
      if (spend > btc - reserved) return HOLD;
      v.pending = { side: 'buy', amount: spend, t: t as number };
      return { action: 'buy', pct: BUY_PCT };
    }
  }
  return HOLD;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
