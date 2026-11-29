/*
 * [Domain Contracts]
 *
 * Core data contracts for market selection, provenance tagging,
 * order-flow analytics, realistic paper trading, and blind replay.
 */

/**
 * Supported market category classifications.
 */
export type MarketCategory = "Spot" | "Futures" | "Coin Perpetuals";

/**
 * Explicit data provenance classification to prevent fabricated data claims.
 */
export type DataProvenance =
  | "REAL"
  | "AGGREGATED"
  | "ESTIMATED"
  | "SIMULATED"
  | "UNAVAILABLE";

/**
 * Supported timeframe intervals from 1 second to 1 month plus custom intervals.
 */
export type Timeframe =
  | "1s"
  | "5s"
  | "10s"
  | "15s"
  | "30s"
  | "1m"
  | "2m"
  | "3m"
  | "5m"
  | "10m"
  | "15m"
  | "20m"
  | "30m"
  | "45m"
  | "1h"
  | "2h"
  | "3h"
  | "4h"
  | "6h"
  | "8h"
  | "12h"
  | "1D"
  | "1W"
  | "1M"
  | string;

/**
 * Exchange venue descriptor with live integration status and fee schedule.
 */
export interface ExchangeVenue {
  id: string;
  name: string;
  category: MarketCategory;
  connected: boolean;
  provenance: DataProvenance;
  makerFeeRate: number;
  takerFeeRate: number;
  tickSize: number;
  minOrderSize: number;
  supportedPairs: string[];
  historicalDataTypes: string[];
}

/**
 * Individual executed trade tick with aggressor side classification.
 */
export interface TradeTick {
  timestamp: number;
  price: number;
  quantity: number;
  side: "buy" | "sell";
  exchange: string;
  symbol: string;
  provenance: DataProvenance;
}

/**
 * Price-level bid and ask footprint cluster inside a single bar.
 */
export interface FootprintLevel {
  price: number;
  bidVolume: number;
  askVolume: number;
  totalVolume: number;
  delta: number;
  buyImbalance: boolean;
  sellImbalance: boolean;
  absorption: boolean;
}

/**
 * Aggregated OHLCV and order-flow candlestick bar.
 */
export interface CandleBar {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  cumulativeDelta: number;
  openInterest: number;
  fundingRate: number;
  liquidationsVolume: number;
  provenance: DataProvenance;
  footprint: FootprintLevel[];
  stackedBuyImbalances: number;
  stackedSellImbalances: number;
  unfinishedAuctionHigh: boolean;
  unfinishedAuctionLow: boolean;
  exhaustionHigh: boolean;
  exhaustionLow: boolean;
}

/**
 * Single price row in a Volume Profile or Delta Profile distribution.
 */
export interface ProfileBin {
  price: number;
  totalVolume: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  isPoc: boolean;
  inValueArea: boolean;
  isHvn: boolean;
  isLvn: boolean;
}

/**
 * Complete Volume and Delta Profile calculation output.
 */
export interface VolumeProfileResult {
  bins: ProfileBin[];
  poc: number;
  deltaPoc: number;
  vah: number;
  val: number;
  totalVolume: number;
  totalDelta: number;
  valueAreaPercent: number;
  nakedPocLevels: number[];
}

/**
 * Single resting order-book depth level for DOM and liquidity heatmaps.
 */
export interface OrderBookLevel {
  price: number;
  bidSize: number;
  askSize: number;
  imbalanceRatio: number;
  isLiquidityWall: boolean;
}

/**
 * Depth of Market (DOM) snapshot at a specific timestamp.
 */
export interface DomSnapshot {
  timestamp: number;
  symbol: string;
  exchange: string;
  lastPrice: number;
  spread: number;
  totalBidDepth: number;
  totalAskDepth: number;
  imbalancePercent: number;
  provenance: DataProvenance;
  levels: OrderBookLevel[];
}

/**
 * Volume bubble visual marker for large executed trades.
 */
export interface VolumeBubble {
  timestamp: number;
  price: number;
  volume: number;
  delta: number;
  side: "buy" | "sell";
  radius: number;
}

/**
 * Technical indicator overlays aligned with candle timestamps.
 */
export interface IndicatorSeries {
  vwap: number[];
  vwapUpperBand: number[];
  vwapLowerBand: number[];
  ema20: number[];
  sma50: number[];
  rsi14: number[];
  atr14: number[];
  cvd: number[];
  fairValueGaps: {
    index: number;
    timestamp: number;
    type: "bullish" | "bearish";
    top: number;
    bottom: number;
  }[];
  swingHighs: number[];
  swingLows: number[];
}

/**
 * Paper-trading order specification.
 */
export interface PaperOrder {
  id: string;
  createdAt: number;
  exchange: string;
  symbol: string;
  side: "buy" | "sell";
  type: "market" | "limit" | "stop" | "stop_loss" | "take_profit" | "trailing_stop";
  quantity: number;
  filledQuantity: number;
  price: number;
  stopPrice?: number;
  trailingOffset?: number;
  leverage: number;
  stopLoss?: number;
  takeProfitLevels?: number[];
  status: "open" | "partially_filled" | "filled" | "cancelled" | "rejected";
  rejectionReason?: string;
  strategy: string;
  queueAheadVolume: number;
}

/**
 * Active leveraged or unleveraged paper-trading position.
 */
export interface PaperPosition {
  id: string;
  openedAt: number;
  exchange: string;
  symbol: string;
  side: "long" | "short";
  quantity: number;
  entryPrice: number;
  markPrice: number;
  leverage: number;
  marginUsed: number;
  liquidationPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  unrealizedPnl: number;
  realizedPnl: number;
  feesPaid: number;
  fundingPaid: number;
  slippageCost: number;
  strategy: string;
  isReplay: boolean;
  replayDate?: string;
}

/**
 * Completed trade record stored in the automated trading journal.
 */
export interface TradeJournalEntry {
  id: string;
  exchange: string;
  symbol: string;
  side: "long" | "short";
  entryPrice: number;
  exitPrice: number;
  entryTime: number;
  exitTime: number;
  quantity: number;
  stopLoss?: number;
  takeProfit?: number;
  fees: number;
  slippage: number;
  grossPnl: number;
  netPnl: number;
  rMultiple: number;
  strategy: string;
  isReplay: boolean;
  replayDate?: string;
  notes: string;
  mistakes: string[];
}

/**
 * Daily summary row for the Trading Training Calendar heatmap.
 */
export interface CalendarDayMetrics {
  date: string;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  netPnl: number;
  profitFactor: number;
  averageWin: number;
  averageLoss: number;
  averageR: number;
  maxDrawdown: number;
  isReplaySession: boolean;
}

/**
 * Portfolio analytics summary computed from the trade journal.
 */
export interface PerformanceAnalytics {
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  averageR: number;
  expectancy: number;
  riskRewardRatio: number;
  netPnl: number;
  maxDrawdown: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  equityCurve: { timestamp: number; equity: number; drawdown: number }[];
  byStrategy: Record<string, { trades: number; winRate: number; netPnl: number }>;
  bySymbol: Record<string, { trades: number; winRate: number; netPnl: number }>;
}

/**
 * Historical dataset download job managed by the Download Manager.
 */
export interface DownloadJob {
  id: string;
  exchange: string;
  symbol: string;
  startDate: string;
  endDate: string;
  dataTypes: ("candles" | "trades" | "ticks" | "orderbook" | "funding" | "open_interest")[];
  status: "completed" | "paused" | "downloading" | "cancelled";
  progressPercent: number;
  estimatedSizeMb: number;
  recordsCount: number;
  duplicatesRemoved: number;
  missingGapsDetected: number;
}

/**
 * Automated verification test result displayed in the QA dashboard.
 */
export interface QaVerificationResult {
  id: string;
  category: string;
  name: string;
  status: "passed" | "failed" | "partial" | "unavailable_data";
  details: string;
}
