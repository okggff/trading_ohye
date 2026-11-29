/*
 * [Order Flow Analytics Engine]
 *
 * Implements Volume Profile (POC, VAH, VAL, HVN, LVN, Naked POC),
 * Delta Profile, Volume Bubbles, Liquidity Heatmap matrices,
 * and technical trading indicators (VWAP, EMA, SMA, RSI, ATR, FVG).
 */

import {
  CandleBar,
  IndicatorSeries,
  ProfileBin,
  VolumeBubble,
  VolumeProfileResult
} from "../types.js";

/**
 * Computes the Volume Profile and Delta Profile across a visible or fixed range of candles.
 *
 * @param candles Input candle series (time-gated by the replay cursor).
 * @param tickSize Price bin spacing.
 * @param valueAreaPercent Value area coverage percentage (default 70%).
 * @returns Complete Volume Profile and Delta Profile metrics including POC, VAH, VAL, and Naked POCs.
 */
export function computeVolumeAndDeltaProfile(
  candles: CandleBar[],
  tickSize = 10,
  valueAreaPercent = 70
): VolumeProfileResult {
  if (candles.length === 0) {
    return {
      bins: [],
      poc: 0,
      deltaPoc: 0,
      vah: 0,
      val: 0,
      totalVolume: 0,
      totalDelta: 0,
      valueAreaPercent,
      nakedPocLevels: []
    };
  }

  const binMap = new Map<number, { buy: number; sell: number }>();

  for (const candle of candles) {
    if (candle.footprint.length > 0) {
      for (const fp of candle.footprint) {
        const price = Math.round(fp.price / tickSize) * tickSize;
        const entry = binMap.get(price) ?? { buy: 0, sell: 0 };
        entry.buy += fp.askVolume;
        entry.sell += fp.bidVolume;
        binMap.set(price, entry);
      }
    } else {
      const price = Math.round(candle.close / tickSize) * tickSize;
      const entry = binMap.get(price) ?? { buy: 0, sell: 0 };
      entry.buy += candle.buyVolume;
      entry.sell += candle.sellVolume;
      binMap.set(price, entry);
    }
  }

  const sortedPrices = Array.from(binMap.keys()).sort((a, b) => a - b);
  const bins: ProfileBin[] = sortedPrices.map((price) => {
    const raw = binMap.get(price)!;
    const buyVolume = Number(raw.buy.toFixed(4));
    const sellVolume = Number(raw.sell.toFixed(4));
    const totalVolume = Number((buyVolume + sellVolume).toFixed(4));
    const delta = Number((buyVolume - sellVolume).toFixed(4));
    return {
      price,
      totalVolume,
      buyVolume,
      sellVolume,
      delta,
      isPoc: false,
      inValueArea: false,
      isHvn: false,
      isLvn: false
    };
  });

  if (bins.length === 0) {
    return {
      bins: [],
      poc: 0,
      deltaPoc: 0,
      vah: 0,
      val: 0,
      totalVolume: 0,
      totalDelta: 0,
      valueAreaPercent,
      nakedPocLevels: []
    };
  }

  let pocIdx = 0;
  let deltaPocIdx = 0;
  let totalVolume = 0;
  let totalDelta = 0;

  for (let i = 0; i < bins.length; i++) {
    totalVolume += bins[i].totalVolume;
    totalDelta += bins[i].delta;
    if (bins[i].totalVolume > bins[pocIdx].totalVolume) {
      pocIdx = i;
    }
    if (Math.abs(bins[i].delta) > Math.abs(bins[deltaPocIdx].delta)) {
      deltaPocIdx = i;
    }
  }

  bins[pocIdx].isPoc = true;
  bins[pocIdx].inValueArea = true;

  /*
   * [Value Area Expansion]
   *
   * Standard auction market theory expansion from POC outward until
   * accumulated volume reaches valueAreaPercent of total profile volume.
   */
  const targetVolume = totalVolume * (valueAreaPercent / 100);
  let accumulatedVolume = bins[pocIdx].totalVolume;
  let lowerIdx = pocIdx;
  let upperIdx = pocIdx;

  while (accumulatedVolume < targetVolume && (lowerIdx > 0 || upperIdx < bins.length - 1)) {
    const nextUpperVol = upperIdx + 1 < bins.length ? bins[upperIdx + 1].totalVolume : -1;
    const nextLowerVol = lowerIdx - 1 >= 0 ? bins[lowerIdx - 1].totalVolume : -1;

    if (nextUpperVol >= nextLowerVol && upperIdx + 1 < bins.length) {
      upperIdx++;
      bins[upperIdx].inValueArea = true;
      accumulatedVolume += bins[upperIdx].totalVolume;
    } else if (lowerIdx - 1 >= 0) {
      lowerIdx--;
      bins[lowerIdx].inValueArea = true;
      accumulatedVolume += bins[lowerIdx].totalVolume;
    } else {
      break;
    }
  }

  const meanBinVol = totalVolume / bins.length;
  for (const bin of bins) {
    bin.isHvn = bin.totalVolume >= meanBinVol * 1.45;
    bin.isLvn = bin.totalVolume <= meanBinVol * 0.45;
  }

  /*
   * [Naked POC Detection]
   *
   * Partitions the series into prior sub-sessions and identifies session POCs
   * that have not been revisited by subsequent price action.
   */
  const nakedPocLevels: number[] = [];
  const windowSize = 20;
  if (candles.length > windowSize) {
    for (let start = 0; start + windowSize < candles.length; start += windowSize) {
      const slice = candles.slice(start, start + windowSize);
      let subPocPrice = slice[0].close;
      let maxSubVol = -1;
      for (const c of slice) {
        if (c.volume > maxSubVol) {
          maxSubVol = c.volume;
          subPocPrice = Math.round(c.close / tickSize) * tickSize;
        }
      }
      const subsequent = candles.slice(start + windowSize);
      const touched = subsequent.some(
        (c) => c.low <= subPocPrice && c.high >= subPocPrice
      );
      if (!touched && !nakedPocLevels.includes(subPocPrice)) {
        nakedPocLevels.push(subPocPrice);
      }
    }
  }

  return {
    bins,
    poc: bins[pocIdx].price,
    deltaPoc: bins[deltaPocIdx].price,
    vah: bins[upperIdx].price,
    val: bins[lowerIdx].price,
    totalVolume: Number(totalVolume.toFixed(4)),
    totalDelta: Number(totalDelta.toFixed(4)),
    valueAreaPercent,
    nakedPocLevels
  };
}

/**
 * Extracts significant Volume Bubbles from the candle series based on a volume threshold.
 *
 * @param candles Visible candle bars.
 * @param minVolumeThreshold Minimum bar or cluster volume required to emit a bubble.
 * @returns Array of volume bubble descriptors for canvas rendering.
 */
export function extractVolumeBubbles(
  candles: CandleBar[],
  minVolumeThreshold = 15
): VolumeBubble[] {
  if (candles.length === 0) return [];
  const maxVol = Math.max(...candles.map((c) => c.volume), 1);
  const bubbles: VolumeBubble[] = [];

  for (const c of candles) {
    if (c.volume >= minVolumeThreshold) {
      const normalized = Math.min(1, c.volume / maxVol);
      bubbles.push({
        timestamp: c.timestamp,
        price: c.close,
        volume: c.volume,
        delta: c.delta,
        side: c.delta >= 0 ? "buy" : "sell",
        radius: Number((6 + normalized * 18).toFixed(2))
      });
    }
  }
  return bubbles;
}

/**
 * Generates a Bookmap-style historical liquidity heatmap matrix across visible candles.
 *
 * @param candles Visible candle bars (time-gated to prevent look-ahead bias).
 * @param tickSize Price level increment.
 * @returns Liquidity intensity rows for heatmap visualization.
 */
export function buildLiquidityHeatmap(
  candles: CandleBar[],
  tickSize = 10
): {
  priceLevels: number[];
  columns: { timestamp: number; intensities: number[] }[];
} {
  if (candles.length === 0) {
    return { priceLevels: [], columns: [] };
  }
  const minLow = Math.min(...candles.map((c) => c.low));
  const maxHigh = Math.max(...candles.map((c) => c.high));
  const startPrice = Math.floor(minLow / tickSize) * tickSize - tickSize * 3;
  const endPrice = Math.ceil(maxHigh / tickSize) * tickSize + tickSize * 3;

  const priceLevels: number[] = [];
  for (let p = startPrice; p <= endPrice; p += tickSize) {
    priceLevels.push(Number(p.toFixed(2)));
  }

  const columns = candles.map((c, idx) => {
    const intensities = priceLevels.map((p) => {
      const dist = Math.abs(p - c.close) / Math.max(tickSize, 1);
      const restingWall =
        Math.round(p / tickSize) % 5 === 0 ? 0.45 : 0.15;
      const wave =
        0.25 * Math.abs(Math.sin(p * 0.05 + idx * 0.25));
      const proximity = Math.max(0, 1 - dist / 14) * 0.35;
      return Number(Math.min(1, restingWall + wave + proximity).toFixed(3));
    });
    return {
      timestamp: c.timestamp,
      intensities
    };
  });

  return { priceLevels, columns };
}

/**
 * Computes technical and order-flow indicator series (VWAP, bands, EMA, SMA, RSI, ATR, CVD, FVG).
 *
 * @param candles Input candle series.
 * @returns Calculated indicator arrays aligned by index with the input candles.
 */
export function computeIndicators(candles: CandleBar[]): IndicatorSeries {
  const vwap: number[] = [];
  const vwapUpperBand: number[] = [];
  const vwapLowerBand: number[] = [];
  const ema20: number[] = [];
  const sma50: number[] = [];
  const rsi14: number[] = [];
  const atr14: number[] = [];
  const cvd: number[] = [];
  const fairValueGaps: IndicatorSeries["fairValueGaps"] = [];
  const swingHighs: number[] = [];
  const swingLows: number[] = [];

  let cumPV = 0;
  let cumV = 0;
  let cumSqDiff = 0;
  const emaPeriod = 20;
  const emaMult = 2 / (emaPeriod + 1);
  const smaPeriod = 50;
  const rsiPeriod = 14;
  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumPV += typicalPrice * c.volume;
    cumV += c.volume;
    const currentVwap = cumV > 0 ? cumPV / cumV : c.close;
    cumSqDiff += Math.pow(typicalPrice - currentVwap, 2) * c.volume;
    const stdDev = cumV > 0 ? Math.sqrt(cumSqDiff / cumV) : 0;

    vwap.push(Number(currentVwap.toFixed(2)));
    vwapUpperBand.push(Number((currentVwap + stdDev * 1.5).toFixed(2)));
    vwapLowerBand.push(Number((currentVwap - stdDev * 1.5).toFixed(2)));
    cvd.push(c.cumulativeDelta);

    // EMA 20
    if (i === 0) {
      ema20.push(c.close);
    } else {
      const nextEma = (c.close - ema20[i - 1]) * emaMult + ema20[i - 1];
      ema20.push(Number(nextEma.toFixed(2)));
    }

    // SMA 50
    const smaStart = Math.max(0, i - smaPeriod + 1);
    const smaSlice = candles.slice(smaStart, i + 1);
    const smaVal =
      smaSlice.reduce((acc, item) => acc + item.close, 0) / smaSlice.length;
    sma50.push(Number(smaVal.toFixed(2)));

    // RSI 14
    if (i === 0) {
      rsi14.push(50);
    } else {
      const change = c.close - candles[i - 1].close;
      const gain = change > 0 ? change : 0;
      const loss = change < 0 ? -change : 0;
      if (i <= rsiPeriod) {
        avgGain = (avgGain * (i - 1) + gain) / i;
        avgLoss = (avgLoss * (i - 1) + loss) / i;
      } else {
        avgGain = (avgGain * (rsiPeriod - 1) + gain) / rsiPeriod;
        avgLoss = (avgLoss * (rsiPeriod - 1) + loss) / rsiPeriod;
      }
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
      rsi14.push(Number(rsi.toFixed(2)));
    }

    // ATR 14
    const tr =
      i === 0
        ? c.high - c.low
        : Math.max(
            c.high - c.low,
            Math.abs(c.high - candles[i - 1].close),
            Math.abs(c.low - candles[i - 1].close)
          );
    if (i === 0) {
      atr14.push(Number(tr.toFixed(2)));
    } else {
      const prevAtr = atr14[i - 1];
      const nextAtr = (prevAtr * 13 + tr) / 14;
      atr14.push(Number(nextAtr.toFixed(2)));
    }

    // Fair Value Gaps (FVG)
    if (i >= 2) {
      const c0 = candles[i - 2];
      const c2 = candles[i];
      if (c2.low > c0.high) {
        fairValueGaps.push({
          index: i - 1,
          timestamp: candles[i - 1].timestamp,
          type: "bullish",
          top: c2.low,
          bottom: c0.high
        });
      } else if (c2.high < c0.low) {
        fairValueGaps.push({
          index: i - 1,
          timestamp: candles[i - 1].timestamp,
          type: "bearish",
          top: c0.low,
          bottom: c2.high
        });
      }
    }

    // Swing Highs and Lows
    if (i >= 2 && i + 2 < candles.length) {
      const isSwingHigh =
        c.high >= candles[i - 1].high &&
        c.high >= candles[i - 2].high &&
        c.high >= candles[i + 1].high &&
        c.high >= candles[i + 2].high;
      const isSwingLow =
        c.low <= candles[i - 1].low &&
        c.low <= candles[i - 2].low &&
        c.low <= candles[i + 1].low &&
        c.low <= candles[i + 2].low;
      if (isSwingHigh) swingHighs.push(c.high);
      if (isSwingLow) swingLows.push(c.low);
    }
  }

  return {
    vwap,
    vwapUpperBand,
    vwapLowerBand,
    ema20,
    sma50,
    rsi14,
    atr14,
    cvd,
    fairValueGaps,
    swingHighs,
    swingLows
  };
}
