/*
 * [Paper Trading Engine]
 *
 * Simulates realistic order execution including maker and taker fees,
 * spread, liquidity-dependent slippage, queue-position validation,
 * partial fills, funding payments, and leveraged liquidation.
 */

import {
  CandleBar,
  DomSnapshot,
  PaperOrder,
  PaperPosition,
  TradeJournalEntry
} from "../types.js";
import { listExchanges } from "./marketData.js";

/**
 * Configuration options for the paper trading engine.
 */
export interface PaperEngineConfig {
  startingBalance: number;
  latencyMs: number;
  maintenanceMarginRate: number;
}

/**
 * Realistic Paper Trading and Execution Simulation Engine.
 */
export class PaperTradingEngine {
  private balance: number;
  private latencyMs: number;
  private maintenanceMarginRate: number;
  private orders: PaperOrder[] = [];
  private positions: PaperPosition[] = [];
  private journal: TradeJournalEntry[] = [];
  private seq = 1;

  constructor(config?: Partial<PaperEngineConfig>) {
    this.balance = config?.startingBalance ?? 100_000;
    this.latencyMs = config?.latencyMs ?? 35;
    this.maintenanceMarginRate = config?.maintenanceMarginRate ?? 0.005;
  }

  /**
   * Resets or updates the simulated account cash balance.
   *
   * @param newBalance Target cash balance in USD.
   */
  public setStartingBalance(newBalance: number): void {
    this.balance = Math.max(100, Number(newBalance.toFixed(2)));
  }

  /**
   * Returns current account state including balance, equity, open orders, and positions.
   *
   * @returns Account state snapshot.
   */
  public getAccountState(): {
    balance: number;
    equity: number;
    unrealizedPnl: number;
    latencyMs: number;
    openOrders: PaperOrder[];
    positions: PaperPosition[];
    journal: TradeJournalEntry[];
  } {
    const unrealizedPnl = Number(
      this.positions.reduce((s, p) => s + p.unrealizedPnl, 0).toFixed(2)
    );
    const equity = Number((this.balance + unrealizedPnl).toFixed(2));
    return {
      balance: Number(this.balance.toFixed(2)),
      equity,
      unrealizedPnl,
      latencyMs: this.latencyMs,
      openOrders: this.orders.filter(
        (o) => o.status === "open" || o.status === "partially_filled"
      ),
      positions: [...this.positions],
      journal: [...this.journal]
    };
  }

  /**
   * Submits a simulated order and evaluates immediate execution against current market depth.
   *
   * @param params Order placement parameters.
   * @param activeCandle Current market candle at execution time.
   * @param dom Current Depth of Market snapshot.
   * @param isReplay Whether the trade occurs inside a blind historical replay session.
   * @param replayDate Active historical replay date string.
   * @returns Created and evaluated PaperOrder instance.
   */
  public submitOrder(
    params: {
      exchange: string;
      symbol: string;
      side: "buy" | "sell";
      type: PaperOrder["type"];
      quantity: number;
      price?: number;
      stopPrice?: number;
      trailingOffset?: number;
      leverage?: number;
      stopLoss?: number;
      takeProfitLevels?: number[];
      strategy?: string;
    },
    activeCandle: CandleBar,
    dom: DomSnapshot,
    isReplay = false,
    replayDate?: string
  ): PaperOrder {
    const venue =
      listExchanges().find((e) => e.id === params.exchange) ?? listExchanges()[0];
    const orderId = `ord-${this.seq++}`;
    const leverage = Math.max(1, Math.min(100, params.leverage ?? 5));
    const roundedQty =
      Math.round(params.quantity / venue.minOrderSize) * venue.minOrderSize;
    const rawPrice = params.price ?? activeCandle.close;
    const roundedPrice = Math.round(rawPrice / venue.tickSize) * venue.tickSize;

    const order: PaperOrder = {
      id: orderId,
      createdAt: activeCandle.timestamp + this.latencyMs,
      exchange: venue.id,
      symbol: params.symbol,
      side: params.side,
      type: params.type,
      quantity: Number(roundedQty.toFixed(4)),
      filledQuantity: 0,
      price: Number(roundedPrice.toFixed(2)),
      stopPrice: params.stopPrice,
      trailingOffset: params.trailingOffset,
      leverage,
      stopLoss: params.stopLoss,
      takeProfitLevels: params.takeProfitLevels,
      status: "open",
      strategy: params.strategy ?? "OrderFlow-Breakout",
      queueAheadVolume: 0
    };

    if (order.quantity < venue.minOrderSize) {
      order.status = "rejected";
      order.rejectionReason = `Order quantity ${order.quantity} is below venue minimum ${venue.minOrderSize}`;
      this.orders.push(order);
      return order;
    }

    const requiredMargin = (order.quantity * roundedPrice) / leverage;
    if (requiredMargin > this.balance) {
      order.status = "rejected";
      order.rejectionReason = "Insufficient free margin balance";
      this.orders.push(order);
      return order;
    }

    this.orders.push(order);

    if (order.type === "market") {
      this.executeMarketOrder(order, activeCandle, dom, venue.takerFeeRate, isReplay, replayDate);
    } else if (order.type === "limit") {
      /*
       * [Limit Order Queue Position]
       *
       * Estimates resting liquidity ahead of the limit order at the target level
       * so price touching the level without sufficient volume does not trigger a fake fill.
       */
      const matchingLevel = dom.levels.find(
        (l) => Math.abs(l.price - order.price) <= venue.tickSize
      );
      order.queueAheadVolume = matchingLevel
        ? Number(((matchingLevel.bidSize + matchingLevel.askSize) * 0.6).toFixed(3))
        : 1.25;
      this.evaluateRestingOrders(activeCandle, dom, isReplay, replayDate);
    }

    return order;
  }

  /**
   * Cancels an open order by ID.
   *
   * @param orderId Target order identifier.
   * @returns True if cancelled, false otherwise.
   */
  public cancelOrder(orderId: string): boolean {
    const order = this.orders.find(
      (o) =>
        o.id === orderId &&
        (o.status === "open" || o.status === "partially_filled")
    );
    if (!order) return false;
    order.status = "cancelled";
    return true;
  }

  /**
   * Cancels all currently open or partially filled orders.
   *
   * @returns Number of cancelled orders.
   */
  public cancelAllOrders(): number {
    let count = 0;
    for (const o of this.orders) {
      if (o.status === "open" || o.status === "partially_filled") {
        o.status = "cancelled";
        count++;
      }
    }
    return count;
  }

  /**
   * Partially or fully closes an open position at market with realistic spread and slippage.
   *
   * @param positionId Target position identifier.
   * @param fraction Fraction of the position to close (0.0 to 1.0, default 1.0).
   * @param activeCandle Current candle bar.
   * @param dom Current DOM snapshot.
   * @returns Created trade journal entry or undefined if position was not found.
   */
  public closePosition(
    positionId: string,
    fraction: number,
    activeCandle: CandleBar,
    dom: DomSnapshot
  ): TradeJournalEntry | undefined {
    const idx = this.positions.findIndex((p) => p.id === positionId);
    if (idx === -1) return undefined;

    const pos = this.positions[idx];
    const venue =
      listExchanges().find((e) => e.id === pos.exchange) ?? listExchanges()[0];
    const closeRatio = Math.max(0.1, Math.min(1, fraction));
    const closeQty = Number((pos.quantity * closeRatio).toFixed(4));

    const availableDepth =
      pos.side === "long" ? dom.totalBidDepth : dom.totalAskDepth;
    const depthRatio = closeQty / Math.max(1, availableDepth);
    const halfSpread = dom.spread * 0.5;
    const slippage = Number((halfSpread + depthRatio * dom.spread * 2.5).toFixed(2));
    const exitPrice = Number(
      (pos.side === "long"
        ? activeCandle.close - slippage
        : activeCandle.close + slippage
      ).toFixed(2)
    );

    const grossPnl = Number(
      (
        (pos.side === "long"
          ? exitPrice - pos.entryPrice
          : pos.entryPrice - exitPrice) * closeQty
      ).toFixed(2)
    );
    const closeFee = Number((closeQty * exitPrice * venue.takerFeeRate).toFixed(2));
    const proRataEntryFee = Number((pos.feesPaid * closeRatio).toFixed(2));
    const proRataSlippage = Number(
      (pos.slippageCost * closeRatio + slippage * closeQty).toFixed(2)
    );
    const totalFees = Number((proRataEntryFee + closeFee + pos.fundingPaid * closeRatio).toFixed(2));
    const netPnl = Number((grossPnl - totalFees).toFixed(2));

    this.balance = Number((this.balance + grossPnl - closeFee).toFixed(2));

    const riskPerUnit = pos.stopLoss
      ? Math.max(venue.tickSize, Math.abs(pos.entryPrice - pos.stopLoss))
      : Math.max(venue.tickSize, pos.entryPrice * 0.01);
    const initialRisk = riskPerUnit * closeQty;
    const rMultiple = Number((netPnl / Math.max(1, initialRisk)).toFixed(2));

    const entry: TradeJournalEntry = {
      id: `trd-${this.seq++}`,
      exchange: pos.exchange,
      symbol: pos.symbol,
      side: pos.side,
      entryPrice: pos.entryPrice,
      exitPrice,
      entryTime: pos.openedAt,
      exitTime: activeCandle.timestamp,
      quantity: closeQty,
      stopLoss: pos.stopLoss,
      takeProfit: pos.takeProfit,
      fees: totalFees,
      slippage: proRataSlippage,
      grossPnl,
      netPnl,
      rMultiple,
      strategy: pos.strategy,
      isReplay: pos.isReplay,
      replayDate: pos.replayDate,
      notes: "Executed via realistic order-flow simulator",
      mistakes: netPnl < 0 && !pos.stopLoss ? ["Missing predefined stop-loss"] : []
    };

    this.journal.push(entry);

    if (closeRatio >= 0.999) {
      this.positions.splice(idx, 1);
    } else {
      pos.quantity = Number((pos.quantity - closeQty).toFixed(4));
      pos.marginUsed = Number((pos.marginUsed * (1 - closeRatio)).toFixed(2));
      pos.feesPaid = Number((pos.feesPaid * (1 - closeRatio)).toFixed(2));
      pos.slippageCost = Number((pos.slippageCost * (1 - closeRatio)).toFixed(2));
      pos.realizedPnl = Number((pos.realizedPnl + netPnl).toFixed(2));
    }

    return entry;
  }

  /**
   * Advances open orders and active positions against a new market candle and DOM state.
   *
   * @param activeCandle Latest market candle at the replay or live cursor.
   * @param dom Latest DOM snapshot.
   * @param isReplay Whether replay mode is active.
   * @param replayDate Replay date string if applicable.
   */
  public onMarketStep(
    activeCandle: CandleBar,
    dom: DomSnapshot,
    isReplay = false,
    replayDate?: string
  ): void {
    this.evaluateRestingOrders(activeCandle, dom, isReplay, replayDate);
    this.updateOpenPositions(activeCandle, dom);
  }

  private executeMarketOrder(
    order: PaperOrder,
    activeCandle: CandleBar,
    dom: DomSnapshot,
    takerFeeRate: number,
    isReplay: boolean,
    replayDate?: string
  ): void {
    const availableDepth =
      order.side === "buy" ? dom.totalAskDepth : dom.totalBidDepth;
    const depthRatio = order.quantity / Math.max(1, availableDepth);
    const halfSpread = dom.spread * 0.5;
    const slippage = Number((halfSpread + depthRatio * dom.spread * 2.5).toFixed(2));
    const fillPrice = Number(
      (order.side === "buy"
        ? activeCandle.close + slippage
        : activeCandle.close - slippage
      ).toFixed(2)
    );

    order.filledQuantity = order.quantity;
    order.price = fillPrice;
    order.status = "filled";

    const fee = Number((order.quantity * fillPrice * takerFeeRate).toFixed(2));
    this.balance = Number((this.balance - fee).toFixed(2));

    this.openOrMergePosition(
      order,
      fillPrice,
      order.quantity,
      fee,
      Number((slippage * order.quantity).toFixed(2)),
      isReplay,
      replayDate
    );
  }

  private evaluateRestingOrders(
    activeCandle: CandleBar,
    dom: DomSnapshot,
    isReplay: boolean,
    replayDate?: string
  ): void {
    for (const order of this.orders) {
      if (order.status !== "open" && order.status !== "partially_filled") {
        continue;
      }
      const venue =
        listExchanges().find((e) => e.id === order.exchange) ?? listExchanges()[0];

      if (order.type === "limit") {
        const priceReached =
          (order.side === "buy" && activeCandle.low <= order.price) ||
          (order.side === "sell" && activeCandle.high >= order.price);

        if (!priceReached) continue;

        /*
         * [Queue-Position Fill Verification]
         *
         * Requires traded volume at or beyond the limit price to exceed
         * the estimated queue ahead before filling, supporting partial fills.
         */
        const tradedThroughVolume =
          order.side === "buy" ? activeCandle.sellVolume : activeCandle.buyVolume;

        if (tradedThroughVolume <= order.queueAheadVolume) {
          order.queueAheadVolume = Number(
            Math.max(0, order.queueAheadVolume - tradedThroughVolume * 0.5).toFixed(3)
          );
          continue;
        }

        const executableVol = tradedThroughVolume - order.queueAheadVolume;
        const remaining = Number((order.quantity - order.filledQuantity).toFixed(4));
        const fillQty = Number(Math.min(remaining, executableVol).toFixed(4));

        if (fillQty <= 0) continue;

        order.filledQuantity = Number((order.filledQuantity + fillQty).toFixed(4));
        order.queueAheadVolume = 0;
        order.status =
          order.filledQuantity >= order.quantity ? "filled" : "partially_filled";

        const fee = Number((fillQty * order.price * venue.makerFeeRate).toFixed(2));
        this.balance = Number((this.balance - fee).toFixed(2));

        this.openOrMergePosition(
          order,
          order.price,
          fillQty,
          fee,
          0,
          isReplay,
          replayDate
        );
      } else if (order.type === "stop" || order.type === "stop_loss") {
        const trigger = order.stopPrice ?? order.price;
        const triggered =
          (order.side === "buy" && activeCandle.high >= trigger) ||
          (order.side === "sell" && activeCandle.low <= trigger);
        if (triggered) {
          this.executeMarketOrder(
            order,
            activeCandle,
            dom,
            venue.takerFeeRate,
            isReplay,
            replayDate
          );
        }
      }
    }
  }

  private openOrMergePosition(
    order: PaperOrder,
    fillPrice: number,
    fillQty: number,
    fee: number,
    slippageCost: number,
    isReplay: boolean,
    replayDate?: string
  ): void {
    const side: "long" | "short" = order.side === "buy" ? "long" : "short";
    const marginUsed = Number(((fillQty * fillPrice) / order.leverage).toFixed(2));
    const liqDistance = fillPrice * (1 / order.leverage - this.maintenanceMarginRate);
    const liquidationPrice = Number(
      (side === "long"
        ? Math.max(0.01, fillPrice - liqDistance)
        : fillPrice + liqDistance
      ).toFixed(2)
    );

    const pos: PaperPosition = {
      id: `pos-${this.seq++}`,
      openedAt: order.createdAt,
      exchange: order.exchange,
      symbol: order.symbol,
      side,
      quantity: fillQty,
      entryPrice: fillPrice,
      markPrice: fillPrice,
      leverage: order.leverage,
      marginUsed,
      liquidationPrice,
      stopLoss: order.stopLoss,
      takeProfit:
        order.takeProfitLevels && order.takeProfitLevels.length > 0
          ? order.takeProfitLevels[0]
          : undefined,
      unrealizedPnl: 0,
      realizedPnl: -fee,
      feesPaid: fee,
      fundingPaid: 0,
      slippageCost,
      strategy: order.strategy,
      isReplay,
      replayDate
    };

    this.positions.push(pos);
  }

  private updateOpenPositions(activeCandle: CandleBar, dom: DomSnapshot): void {
    const toClose: { id: string; reason: string }[] = [];

    for (const pos of this.positions) {
      if (pos.symbol !== dom.symbol) continue;
      pos.markPrice = activeCandle.close;

      const priceDiff =
        pos.side === "long"
          ? activeCandle.close - pos.entryPrice
          : pos.entryPrice - activeCandle.close;
      pos.unrealizedPnl = Number((priceDiff * pos.quantity).toFixed(2));

      // Perpetual funding payment accrual
      const fundingDelta = Number(
        (pos.quantity * activeCandle.close * activeCandle.fundingRate * 0.1).toFixed(2)
      );
      pos.fundingPaid = Number((pos.fundingPaid + fundingDelta).toFixed(2));

      // Liquidation threshold check
      const liquidated =
        (pos.side === "long" && activeCandle.low <= pos.liquidationPrice) ||
        (pos.side === "short" && activeCandle.high >= pos.liquidationPrice);

      if (liquidated) {
        toClose.push({ id: pos.id, reason: "Liquidation" });
        continue;
      }

      // Stop-loss check
      if (pos.stopLoss) {
        const slHit =
          (pos.side === "long" && activeCandle.low <= pos.stopLoss) ||
          (pos.side === "short" && activeCandle.high >= pos.stopLoss);
        if (slHit) {
          toClose.push({ id: pos.id, reason: "Stop-Loss" });
          continue;
        }
      }

      // Take-profit check
      if (pos.takeProfit) {
        const tpHit =
          (pos.side === "long" && activeCandle.high >= pos.takeProfit) ||
          (pos.side === "short" && activeCandle.low <= pos.takeProfit);
        if (tpHit) {
          toClose.push({ id: pos.id, reason: "Take-Profit" });
        }
      }
    }

    for (const item of toClose) {
      this.closePosition(item.id, 1.0, activeCandle, dom);
    }
  }

  /**
   * Appends or replaces trade journal entries during data import restoration.
   *
   * @param entries Imported trade journal entries.
   */
  public importJournalEntries(entries: TradeJournalEntry[]): void {
    for (const e of entries) {
      if (!this.journal.some((j) => j.id === e.id)) {
        this.journal.push(e);
      }
    }
  }

  /**
   * Updates notes and mistake tags on a recorded trade journal entry.
   *
   * @param tradeId Trade journal identifier.
   * @param notes User observation notes.
   * @param mistakes Array of tagged trading mistakes.
   * @returns Updated trade journal entry or undefined.
   */
  public annotateTrade(
    tradeId: string,
    notes: string,
    mistakes: string[]
  ): TradeJournalEntry | undefined {
    const entry = this.journal.find((j) => j.id === tradeId);
    if (!entry) return undefined;
    entry.notes = notes;
    entry.mistakes = mistakes;
    return entry;
  }
}
