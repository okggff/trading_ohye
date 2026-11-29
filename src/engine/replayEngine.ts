/*
 * [Historical Market Replay Engine]
 *
 * Implements the Random Day Generator, playback speed controls,
 * forward and backward single-candle stepping, and strict zero-look-ahead
 * data slicing so future market activity never leaks into the visible state.
 */

import {
  CandleBar,
  DataProvenance,
  DomSnapshot,
  IndicatorSeries,
  Timeframe,
  VolumeBubble,
  VolumeProfileResult
} from "../types.js";
import {
  buildDomSnapshot,
  convertCandleTimeframe,
  generateHistoricalDataset
} from "./marketData.js";
import {
  buildLiquidityHeatmap,
  computeIndicators,
  computeVolumeAndDeltaProfile,
  extractVolumeBubbles
} from "./orderFlow.js";

/**
 * Allowed preset and custom replay speeds.
 */
export const REPLAY_SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 20];

/**
 * Snapshot of the visible market state at the current replay cursor.
 */
export interface ReplayVisibleState {
  isReplayActive: boolean;
  isPlaying: boolean;
  speed: number;
  exchangeList: string[];
  symbol: string;
  timeframe: Timeframe;
  provenance: DataProvenance;
  tickSize: number;
  cursorIndex: number;
  totalHiddenFutureBars: number;
  totalBarsInDataset: number;
  blindSessionToken: string;
  revealedReplayDate: string;
  visibleCandles: CandleBar[];
  activeCandle: CandleBar;
  volumeProfile: VolumeProfileResult;
  dom: DomSnapshot;
  indicators: IndicatorSeries;
  volumeBubbles: VolumeBubble[];
  liquidityHeatmap: {
    priceLevels: number[];
    columns: { timestamp: number; intensities: number[] }[];
  };
}

/**
 * Blind Historical Market Replay Controller.
 */
export class HistoricalReplayEngine {
  private baseCandles: CandleBar[] = [];
  private timeframeCandles: CandleBar[] = [];
  private exchangeList: string[] = ["binancef"];
  private symbol = "BTCUSDT";
  private timeframe: Timeframe = "1m";
  private provenance: DataProvenance = "REAL";
  private tickSize = 10;
  private cursorIndex = 60;
  private isReplayActive = true;
  private isPlaying = false;
  private speed = 1;
  private blindMode = true;
  private selectedSessionDate = "2026-03-15";

  constructor() {
    this.loadDataset(["binancef"], "BTCUSDT", "1m", Date.UTC(2026, 2, 15, 8, 0, 0));
  }

  /**
   * Loads or reloads the underlying historical dataset for the selected venues, pair, and timeframe.
   *
   * @param exchanges Array of selected exchange IDs.
   * @param symbol Trading pair symbol.
   * @param timeframe Active chart timeframe.
   * @param startTimestamp Starting UTC timestamp in milliseconds.
   */
  public loadDataset(
    exchanges: string[],
    symbol: string,
    timeframe: Timeframe,
    startTimestamp = Date.UTC(2026, 2, 15, 8, 0, 0)
  ): void {
    this.exchangeList = exchanges.length > 0 ? exchanges : ["binancef"];
    this.symbol = symbol;
    this.timeframe = timeframe;
    this.selectedSessionDate = new Date(startTimestamp).toISOString().slice(0, 10);

    const ds = generateHistoricalDataset(
      this.symbol,
      this.exchangeList,
      160,
      startTimestamp
    );
    this.baseCandles = ds.candles;
    this.provenance = ds.provenance;
    this.tickSize = ds.tickSize;

    this.recomputeTimeframeSeries();
    this.cursorIndex = Math.min(
      Math.max(25, Math.floor(this.timeframeCandles.length * 0.45)),
      Math.max(0, this.timeframeCandles.length - 1)
    );
  }

  /**
   * Switches the active chart timeframe while preserving chronological replay synchronization.
   *
   * @param newTimeframe Target timeframe string.
   */
  public setTimeframe(newTimeframe: Timeframe): void {
    const currentTs =
      this.timeframeCandles[this.cursorIndex]?.timestamp ??
      this.baseCandles[0]?.timestamp ??
      Date.now();
    this.timeframe = newTimeframe;
    this.recomputeTimeframeSeries();

    let syncedIdx = this.timeframeCandles.findIndex((c) => c.timestamp >= currentTs);
    if (syncedIdx === -1) {
      syncedIdx = Math.max(0, this.timeframeCandles.length - 1);
    }
    this.cursorIndex = Math.max(1, syncedIdx);
  }

  /**
   * Generates a random historical trading day within the requested date range
   * and activates blind replay mode to hide future price action.
   *
   * @param params Selection criteria for the random historical session.
   * @returns Newly initialized visible replay state.
   */
  public generateRandomBlindDay(params: {
    exchanges?: string[];
    symbol?: string;
    timeframe?: Timeframe;
    startDate?: string;
    endDate?: string;
    deterministicSeed?: number;
  }): ReplayVisibleState {
    const startMs = params.startDate
      ? Date.parse(params.startDate)
      : Date.UTC(2025, 0, 1, 0, 0, 0);
    const endMs = params.endDate
      ? Date.parse(params.endDate)
      : Date.UTC(2026, 10, 1, 0, 0, 0);
    const spanDays = Math.max(1, Math.floor((endMs - startMs) / 86_400_000));
    const randVal =
      params.deterministicSeed !== undefined
        ? Math.abs(Math.sin(params.deterministicSeed) * 10000) % 1
        : Math.random();
    const randomDayOffset = Math.floor(randVal * spanDays);
    const chosenTimestamp = startMs + randomDayOffset * 86_400_000 + 8 * 3_600_000;

    this.blindMode = true;
    this.isReplayActive = true;
    this.isPlaying = false;

    this.loadDataset(
      params.exchanges ?? this.exchangeList,
      params.symbol ?? this.symbol,
      params.timeframe ?? this.timeframe,
      chosenTimestamp
    );

    return this.getVisibleState();
  }

  /**
   * Controls replay playback (play, pause, resume, step forward, step backward, speed).
   *
   * @param action Replay control command.
   * @param speedMultiplier Optional replay speed multiplier (0.25x to 20x or custom).
   * @returns Updated visible replay state.
   */
  public controlReplay(
    action: "play" | "pause" | "resume" | "step_forward" | "step_backward" | "set_speed" | "reveal_date",
    speedMultiplier?: number
  ): ReplayVisibleState {
    if (action === "play" || action === "resume") {
      this.isPlaying = true;
    } else if (action === "pause") {
      this.isPlaying = false;
    } else if (action === "step_forward") {
      if (this.cursorIndex + 1 < this.timeframeCandles.length) {
        this.cursorIndex++;
      } else {
        this.isPlaying = false;
      }
    } else if (action === "step_backward") {
      if (this.cursorIndex > 5) {
        this.cursorIndex--;
      }
    } else if (action === "set_speed" && speedMultiplier && speedMultiplier > 0) {
      this.speed = speedMultiplier;
    } else if (action === "reveal_date") {
      this.blindMode = false;
    }
    return this.getVisibleState();
  }

  /**
   * Returns the current time-gated visible state.
   * Future candles, future volume, future indicators, and future order-flow
   * beyond cursorIndex are strictly excluded to prevent look-ahead bias.
   *
   * @returns Look-ahead-free ReplayVisibleState snapshot.
   */
  public getVisibleState(): ReplayVisibleState {
    if (this.timeframeCandles.length === 0) {
      const dummyCandle: CandleBar = {
        timestamp: Date.now(),
        open: 0,
        high: 0,
        low: 0,
        close: 0,
        volume: 0,
        buyVolume: 0,
        sellVolume: 0,
        delta: 0,
        cumulativeDelta: 0,
        openInterest: 0,
        fundingRate: 0,
        liquidationsVolume: 0,
        provenance: "UNAVAILABLE",
        footprint: [],
        stackedBuyImbalances: 0,
        stackedSellImbalances: 0,
        unfinishedAuctionHigh: false,
        unfinishedAuctionLow: false,
        exhaustionHigh: false,
        exhaustionLow: false
      };
      return {
        isReplayActive: this.isReplayActive,
        isPlaying: false,
        speed: this.speed,
        exchangeList: this.exchangeList,
        symbol: this.symbol,
        timeframe: this.timeframe,
        provenance: "UNAVAILABLE",
        tickSize: this.tickSize,
        cursorIndex: 0,
        totalHiddenFutureBars: 0,
        totalBarsInDataset: 0,
        blindSessionToken: "BLIND-UNAVAILABLE",
        revealedReplayDate: "HIDDEN (Blind Mode)",
        visibleCandles: [],
        activeCandle: dummyCandle,
        volumeProfile: computeVolumeAndDeltaProfile([], this.tickSize),
        dom: buildDomSnapshot(dummyCandle, this.symbol, this.exchangeList[0], this.tickSize),
        indicators: computeIndicators([]),
        volumeBubbles: [],
        liquidityHeatmap: { priceLevels: [], columns: [] }
      };
    }

    /*
     * [Zero Look-Ahead Gate]
     *
     * Slices the dataset strictly from index 0 through cursorIndex inclusive.
     * Every downstream indicator, Volume Profile, Footprint, DOM, and Heatmap
     * is computed solely from visibleCandles.
     */
    const visibleCandles = this.timeframeCandles.slice(0, this.cursorIndex + 1);
    const activeCandle = visibleCandles[visibleCandles.length - 1];
    const volumeProfile = computeVolumeAndDeltaProfile(visibleCandles, this.tickSize, 70);
    const dom = buildDomSnapshot(
      activeCandle,
      this.symbol,
      this.exchangeList[0],
      this.tickSize
    );
    const indicators = computeIndicators(visibleCandles);
    const volumeBubbles = extractVolumeBubbles(visibleCandles, 12);
    const liquidityHeatmap = buildLiquidityHeatmap(
      visibleCandles.slice(-35),
      this.tickSize
    );

    return {
      isReplayActive: this.isReplayActive,
      isPlaying: this.isPlaying,
      speed: this.speed,
      exchangeList: [...this.exchangeList],
      symbol: this.symbol,
      timeframe: this.timeframe,
      provenance: this.provenance,
      tickSize: this.tickSize,
      cursorIndex: this.cursorIndex,
      totalHiddenFutureBars:
        this.timeframeCandles.length - 1 - this.cursorIndex,
      totalBarsInDataset: this.timeframeCandles.length,
      blindSessionToken: `BLIND-${this.symbol}-${Math.abs(activeCandle.timestamp % 99991)}`,
      revealedReplayDate: this.blindMode
        ? "HIDDEN (Blind Replay Active)"
        : this.selectedSessionDate,
      visibleCandles,
      activeCandle,
      volumeProfile,
      dom,
      indicators,
      volumeBubbles,
      liquidityHeatmap
    };
  }

  /**
   * Returns the internal concrete session date for journal archival.
   *
   * @returns ISO date string of the active replay dataset.
   */
  public getActualReplayDate(): string {
    return this.selectedSessionDate;
  }

  private recomputeTimeframeSeries(): void {
    if (this.timeframe === "1m" || this.timeframe === "15s" || this.timeframe === "30s") {
      this.timeframeCandles = [...this.baseCandles];
    } else {
      this.timeframeCandles = convertCandleTimeframe(
        this.baseCandles,
        this.timeframe,
        this.tickSize
      );
    }
  }
}
