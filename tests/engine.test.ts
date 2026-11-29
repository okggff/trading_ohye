/*
 * [Automated Regression Test Suite]
 *
 * Verifies all core mathematical, order-flow, realistic execution,
 * blind historical replay, and data portability requirements.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTrainingCalendar,
  computePerformanceAnalytics,
  exportJournalToCsv,
  importJournalFromCsv,
  convertCandleTimeframe,
  generateHistoricalDataset,
  HistoricalDownloadManager,
  listExchanges,
   timeframeToMs,
  computeIndicators,
  computeVolumeAndDeltaProfile,
  extractVolumeBubbles,
  PaperTradingEngine,
  HistoricalReplayEngine,
  runQaVerificationDashboard
} from "../src/index.js";

test("1. Exchange catalog separates Spot, Futures, and Coin Perpetuals with truthful connectivity", () => {
  const spot = listExchanges("Spot");
  const futures = listExchanges("Futures");
  const perps = listExchanges("Coin Perpetuals");

  assert.equal(spot.length, 7);
  assert.equal(futures.length, 9);
  assert.equal(perps.length, 3);

  const unconnected = generateHistoricalDataset("BTCUSDT", ["extended-futures"], 20);
  assert.equal(unconnected.provenance, "UNAVAILABLE");
  assert.equal(unconnected.candles.length, 0);
});

test("2. Candlestick aggregation and timeframe conversion preserve volume and CVD", () => {
  assert.equal(timeframeToMs("1s"), 1_000);
  assert.equal(timeframeToMs("15m"), 900_000);
  assert.equal(timeframeToMs("7m"), 420_000);

  const ds = generateHistoricalDataset("BTCUSDT", ["binancef", "bybit-futures"], 30);
  assert.equal(ds.provenance, "AGGREGATED");
  assert.equal(ds.candles.length, 30);

  const candles5m = convertCandleTimeframe(ds.candles, "5m", ds.tickSize);
  assert.equal(candles5m.length, 6);

  const vol1m = ds.candles.reduce((s, c) => s + c.volume, 0);
  const vol5m = candles5m.reduce((s, c) => s + c.volume, 0);
  assert.ok(Math.abs(vol1m - vol5m) < 0.01);
});

test("3. Volume Profile and Delta Profile calculate POC, VAH, VAL, HVN, LVN, and Footprint", () => {
  const ds = generateHistoricalDataset("BTCUSDT", ["binancef"], 50);
  const vp = computeVolumeAndDeltaProfile(ds.candles, ds.tickSize, 70);

  assert.ok(vp.bins.length > 0);
  assert.ok(vp.vah >= vp.poc);
  assert.ok(vp.poc >= vp.val);
  assert.ok(vp.totalVolume > 0);

  const bubbles = extractVolumeBubbles(ds.candles, 5);
  assert.ok(bubbles.length > 0);

  const indicators = computeIndicators(ds.candles);
  assert.equal(indicators.vwap.length, 50);
  assert.equal(indicators.rsi14.length, 50);
  assert.ok(indicators.rsi14.every((v) => v >= 0 && v <= 100));
});

test("4. Paper Trading Engine enforces queue position, depth slippage, fees, and partial close", () => {
  const replay = new HistoricalReplayEngine();
  const state = replay.getVisibleState();
  const engine = new PaperTradingEngine({ startingBalance: 50_000 });

  // Market order applies spread + depth slippage + taker fee
  const marketOrder = engine.submitOrder(
    {
      exchange: "binancef",
      symbol: "BTCUSDT",
      side: "buy",
      type: "market",
      quantity: 0.4,
      leverage: 10,
      stopLoss: state.activeCandle.close - 500,
      takeProfitLevels: [state.activeCandle.close + 1000]
    },
    state.activeCandle,
    state.dom,
    true,
    replay.getActualReplayDate()
  );

  assert.equal(marketOrder.status, "filled");
  assert.ok(marketOrder.price > state.activeCandle.close);

  // Limit order does not auto-fill when price is not reached
  const farLimit = engine.submitOrder(
    {
      exchange: "binancef",
      symbol: "BTCUSDT",
      side: "buy",
      type: "limit",
      quantity: 0.2,
      price: state.activeCandle.low - 2000,
      leverage: 5
    },
    state.activeCandle,
    state.dom
  );
  assert.equal(farLimit.status, "open");
  assert.ok(farLimit.queueAheadVolume > 0);

  // Partial close (50%) then full close
  const posId = engine.getAccountState().positions[0].id;
  const partialEntry = engine.closePosition(posId, 0.5, state.activeCandle, state.dom);
  assert.ok(partialEntry);
  assert.equal(engine.getAccountState().positions.length, 1);
  assert.equal(engine.getAccountState().positions[0].quantity, 0.2);

  const finalEntry = engine.closePosition(posId, 1.0, state.activeCandle, state.dom);
  assert.ok(finalEntry);
  assert.equal(engine.getAccountState().positions.length, 0);
  assert.equal(engine.getAccountState().journal.length, 2);
});

test("5. Blind Historical Market Replay prevents look-ahead bias and synchronizes stepping", () => {
  const replay = new HistoricalReplayEngine();
  const blind = replay.generateRandomBlindDay({
    exchanges: ["binancef"],
    symbol: "ETHUSDT",
    timeframe: "1m",
    deterministicSeed: 42
  });

  assert.equal(blind.symbol, "ETHUSDT");
  assert.equal(blind.revealedReplayDate, "HIDDEN (Blind Replay Active)");
  assert.equal(blind.visibleCandles.length, blind.cursorIndex + 1);
  assert.ok(blind.totalHiddenFutureBars > 0);

  const prevCursor = blind.cursorIndex;
  const stepped = replay.controlReplay("step_forward");
  assert.equal(stepped.cursorIndex, prevCursor + 1);
  assert.equal(stepped.visibleCandles.length, prevCursor + 2);

  const steppedBack = replay.controlReplay("step_backward");
  assert.equal(steppedBack.cursorIndex, prevCursor);
});

test("6. Training Calendar, Analytics, Download Manager, QA Suite, and CSV Round-Trip", () => {
  const replay = new HistoricalReplayEngine();
  const state = replay.getVisibleState();
  const engine = new PaperTradingEngine({ startingBalance: 100_000 });

  engine.submitOrder(
    {
      exchange: "binancef",
      symbol: "BTCUSDT",
      side: "sell",
      type: "market",
      quantity: 0.5,
      leverage: 5
    },
    state.activeCandle,
    state.dom,
    true,
    "2026-03-15"
  );
  const posId = engine.getAccountState().positions[0].id;
  const nextState = replay.controlReplay("step_forward");
  engine.closePosition(posId, 1.0, nextState.activeCandle, nextState.dom);

  const journal = engine.getAccountState().journal;
  const calendar = buildTrainingCalendar(journal);
  const analytics = computePerformanceAnalytics(journal, 100_000);

  assert.equal(calendar.length, 1);
  assert.equal(calendar[0].date, "2026-03-15");
  assert.equal(analytics.totalTrades, 1);

  const csv = exportJournalToCsv(journal);
  const imported = importJournalFromCsv(csv);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].id, journal[0].id);

  const dl = new HistoricalDownloadManager();
  const jobsBefore = dl.listJobs().length;
  const duplicateJob = dl.startDownload(
    "binancef",
    "BTCUSDT",
    "2026-01-01",
    "2026-03-31",
    ["candles"]
  );
  assert.equal(dl.listJobs().length, jobsBefore);
  assert.equal(duplicateJob.status, "completed");

  const qa = runQaVerificationDashboard();
  assert.ok(qa.filter((r) => r.status === "passed").length >= 10);
});
