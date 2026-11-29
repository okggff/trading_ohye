/*
 * [Trading Analytics and Portability Engine]
 *
 * Computes the Trading Training Calendar daily heatmap, portfolio
 * performance statistics (equity curve, drawdown, profit factor,
 * expectancy, R-multiple), and CSV/JSON export and import.
 */

import {
  CalendarDayMetrics,
  PerformanceAnalytics,
  TradeJournalEntry
} from "../types.js";

/**
 * Filter criteria for the Trading Training Calendar and Journal analytics.
 */
export interface AnalyticsFilter {
  exchange?: string;
  symbol?: string;
  strategy?: string;
  mode?: "all" | "replay" | "live";
}

/**
 * Filters a list of trade journal entries according to user-selected criteria.
 *
 * @param journal Complete trade journal array.
 * @param filter Optional filter parameters.
 * @returns Filtered trade journal entries.
 */
export function filterJournalEntries(
  journal: TradeJournalEntry[],
  filter?: AnalyticsFilter
): TradeJournalEntry[] {
  if (!filter) return [...journal];
  return journal.filter((entry) => {
    if (filter.exchange && entry.exchange !== filter.exchange) return false;
    if (filter.symbol && entry.symbol !== filter.symbol) return false;
    if (filter.strategy && entry.strategy !== filter.strategy) return false;
    if (filter.mode === "replay" && !entry.isReplay) return false;
    if (filter.mode === "live" && entry.isReplay) return false;
    return true;
  });
}

/**
 * Aggregates trade journal records into daily performance rows for the Training Calendar heatmap.
 *
 * @param journal Input trade journal entries.
 * @param filter Optional calendar filter criteria.
 * @returns Chronological array of daily performance metrics.
 */
export function buildTrainingCalendar(
  journal: TradeJournalEntry[],
  filter?: AnalyticsFilter
): CalendarDayMetrics[] {
  const filtered = filterJournalEntries(journal, filter);
  const byDate = new Map<string, TradeJournalEntry[]>();

  for (const t of filtered) {
    const dateKey =
      t.replayDate ?? new Date(t.exitTime).toISOString().slice(0, 10);
    const list = byDate.get(dateKey) ?? [];
    list.push(t);
    byDate.set(dateKey, list);
  }

  const days: CalendarDayMetrics[] = [];

  for (const [date, trades] of Array.from(byDate.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const winners = trades.filter((t) => t.netPnl > 0);
    const losers = trades.filter((t) => t.netPnl <= 0);
    const grossWins = winners.reduce((s, t) => s + t.netPnl, 0);
    const grossLosses = Math.abs(losers.reduce((s, t) => s + t.netPnl, 0));
    const netPnl = Number(trades.reduce((s, t) => s + t.netPnl, 0).toFixed(2));
    const winRate = Number(((winners.length / trades.length) * 100).toFixed(2));
    const profitFactor =
      grossLosses === 0
        ? grossWins > 0
          ? 99.99
          : 0
        : Number((grossWins / grossLosses).toFixed(2));
    const averageWin =
      winners.length > 0
        ? Number((grossWins / winners.length).toFixed(2))
        : 0;
    const averageLoss =
      losers.length > 0
        ? Number((grossLosses / losers.length).toFixed(2))
        : 0;
    const averageR = Number(
      (
        trades.reduce((s, t) => s + t.rMultiple, 0) / Math.max(1, trades.length)
      ).toFixed(2)
    );

    let peak = 0;
    let running = 0;
    let maxDrawdown = 0;
    for (const t of trades) {
      running += t.netPnl;
      if (running > peak) peak = running;
      const dd = peak - running;
      if (dd > maxDrawdown) maxDrawdown = dd;
    }

    days.push({
      date,
      totalTrades: trades.length,
      winningTrades: winners.length,
      losingTrades: losers.length,
      winRate,
      netPnl,
      profitFactor,
      averageWin,
      averageLoss,
      averageR,
      maxDrawdown: Number(maxDrawdown.toFixed(2)),
      isReplaySession: trades.some((t) => t.isReplay)
    });
  }

  return days;
}

/**
 * Computes comprehensive portfolio performance analytics from the trade journal.
 *
 * @param journal Recorded trade journal entries.
 * @param startingBalance Starting account equity in USD.
 * @param filter Optional filter criteria.
 * @returns Portfolio analytics summary including equity curve and strategy breakdown.
 */
export function computePerformanceAnalytics(
  journal: TradeJournalEntry[],
  startingBalance = 100_000,
  filter?: AnalyticsFilter
): PerformanceAnalytics {
  const trades = filterJournalEntries(journal, filter).sort(
    (a, b) => a.exitTime - b.exitTime
  );

  if (trades.length === 0) {
    return {
      totalTrades: 0,
      winRate: 0,
      profitFactor: 0,
      averageR: 0,
      expectancy: 0,
      riskRewardRatio: 0,
      netPnl: 0,
      maxDrawdown: 0,
      maxConsecutiveWins: 0,
      maxConsecutiveLosses: 0,
      equityCurve: [{ timestamp: Date.now(), equity: startingBalance, drawdown: 0 }],
      byStrategy: {},
      bySymbol: {}
    };
  }

  const winners = trades.filter((t) => t.netPnl > 0);
  const losers = trades.filter((t) => t.netPnl <= 0);
  const grossWins = winners.reduce((s, t) => s + t.netPnl, 0);
  const grossLosses = Math.abs(losers.reduce((s, t) => s + t.netPnl, 0));
  const netPnl = Number(trades.reduce((s, t) => s + t.netPnl, 0).toFixed(2));
  const winRateFraction = winners.length / trades.length;
  const winRate = Number((winRateFraction * 100).toFixed(2));
  const profitFactor =
    grossLosses === 0
      ? grossWins > 0
        ? 99.99
        : 0
      : Number((grossWins / grossLosses).toFixed(2));
  const avgWin = winners.length > 0 ? grossWins / winners.length : 0;
  const avgLoss = losers.length > 0 ? grossLosses / losers.length : 0;
  const riskRewardRatio =
    avgLoss === 0 ? (avgWin > 0 ? 99.99 : 0) : Number((avgWin / avgLoss).toFixed(2));
  const expectancy = Number(
    (winRateFraction * avgWin - (1 - winRateFraction) * avgLoss).toFixed(2)
  );
  const averageR = Number(
    (trades.reduce((s, t) => s + t.rMultiple, 0) / trades.length).toFixed(2)
  );

  let equity = startingBalance;
  let peakEquity = startingBalance;
  let maxDrawdown = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;

  const equityCurve: PerformanceAnalytics["equityCurve"] = [];
  const byStrategy: PerformanceAnalytics["byStrategy"] = {};
  const bySymbol: PerformanceAnalytics["bySymbol"] = {};
  const strategyWins: Record<string, number> = {};
  const symbolWins: Record<string, number> = {};

  for (const t of trades) {
    equity = Number((equity + t.netPnl).toFixed(2));
    if (equity > peakEquity) peakEquity = equity;
    const dd = Number((peakEquity - equity).toFixed(2));
    if (dd > maxDrawdown) maxDrawdown = dd;

    equityCurve.push({
      timestamp: t.exitTime,
      equity,
      drawdown: dd
    });

    if (t.netPnl > 0) {
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > maxConsecutiveWins) maxConsecutiveWins = curWinStreak;
    } else {
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > maxConsecutiveLosses) maxConsecutiveLosses = curLossStreak;
    }

    const stratStat = byStrategy[t.strategy] ?? { trades: 0, winRate: 0, netPnl: 0 };
    stratStat.trades++;
    if (t.netPnl > 0) {
      strategyWins[t.strategy] = (strategyWins[t.strategy] ?? 0) + 1;
    }
    stratStat.netPnl = Number((stratStat.netPnl + t.netPnl).toFixed(2));
    byStrategy[t.strategy] = {
      trades: stratStat.trades,
      winRate: Number(
        (((strategyWins[t.strategy] ?? 0) / stratStat.trades) * 100).toFixed(2)
      ),
      netPnl: stratStat.netPnl
    };

    const symStat = bySymbol[t.symbol] ?? { trades: 0, winRate: 0, netPnl: 0 };
    symStat.trades++;
    if (t.netPnl > 0) {
      symbolWins[t.symbol] = (symbolWins[t.symbol] ?? 0) + 1;
    }
    symStat.netPnl = Number((symStat.netPnl + t.netPnl).toFixed(2));
    bySymbol[t.symbol] = {
      trades: symStat.trades,
      winRate: Number(
        (((symbolWins[t.symbol] ?? 0) / symStat.trades) * 100).toFixed(2)
      ),
      netPnl: symStat.netPnl
    };
  }

  return {
    totalTrades: trades.length,
    winRate,
    profitFactor,
    averageR,
    expectancy,
    riskRewardRatio,
    netPnl,
    maxDrawdown,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    equityCurve,
    byStrategy,
    bySymbol
  };
}

/**
 * Exports trade journal records into an Excel-compatible CSV string.
 *
 * @param journal Trade journal entries to serialize.
 * @returns RFC-compliant CSV content string.
 */
export function exportJournalToCsv(journal: TradeJournalEntry[]): string {
  const headers = [
    "id",
    "exchange",
    "symbol",
    "side",
    "entryPrice",
    "exitPrice",
    "entryTime",
    "exitTime",
    "quantity",
    "fees",
    "slippage",
    "grossPnl",
    "netPnl",
    "rMultiple",
    "strategy",
    "isReplay",
    "replayDate",
    "notes"
  ];
  const rows = journal.map((j) =>
    [
      j.id,
      j.exchange,
      j.symbol,
      j.side,
      j.entryPrice,
      j.exitPrice,
      j.entryTime,
      j.exitTime,
      j.quantity,
      j.fees,
      j.slippage,
      j.grossPnl,
      j.netPnl,
      j.rMultiple,
      j.strategy,
      j.isReplay,
      j.replayDate ?? "",
      `"${(j.notes ?? "").replace(/"/g, '""')}"`
    ].join(",")
  );
  return [headers.join(","), ...rows].join("\n");
}

/**
 * Parses and restores trade journal records from an exported CSV string.
 *
 * @param csvContent Exported CSV text.
 * @returns Reconstructed array of TradeJournalEntry records.
 */
export function importJournalFromCsv(csvContent: string): TradeJournalEntry[] {
  const lines = csvContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length <= 1) return [];

  const entries: TradeJournalEntry[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    if (cols.length < 16) continue;
    entries.push({
      id: cols[0],
      exchange: cols[1],
      symbol: cols[2],
      side: cols[3] === "short" ? "short" : "long",
      entryPrice: Number(cols[4]),
      exitPrice: Number(cols[5]),
      entryTime: Number(cols[6]),
      exitTime: Number(cols[7]),
      quantity: Number(cols[8]),
      fees: Number(cols[9]),
      slippage: Number(cols[10]),
      grossPnl: Number(cols[11]),
      netPnl: Number(cols[12]),
      rMultiple: Number(cols[13]),
      strategy: cols[14],
      isReplay: cols[15] === "true",
      replayDate: cols[16] || undefined,
      notes: (cols[17] || "").replace(/^"|"$/g, "").replace(/""/g, '"'),
      mistakes: []
    });
  }
  return entries;
}
