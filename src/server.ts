/*
 * [Terminal HTTP and API Server]
 *
 * Exposes the market data, order-flow, realistic paper trading,
 * blind historical replay, download manager, and QA verification endpoints
 * while serving the desktop-style trading terminal frontend.
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildTrainingCalendar,
  computePerformanceAnalytics,
  exportJournalToCsv,
  importJournalFromCsv
} from "./engine/analytics.js";
import {
  HistoricalDownloadManager,
  listExchanges
} from "./engine/marketData.js";
import { PaperTradingEngine } from "./engine/paperTrading.js";
import { runQaVerificationDashboard } from "./engine/qaSuite.js";
import { HistoricalReplayEngine } from "./engine/replayEngine.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, "../../public");

const replayEngine = new HistoricalReplayEngine();
const paperEngine = new PaperTradingEngine({ startingBalance: 100_000 });
const downloadManager = new HistoricalDownloadManager();

/**
 * Reads and parses a JSON request body from an incoming HTTP message.
 *
 * @param req Incoming HTTP request stream.
 * @returns Parsed JSON payload object.
 */
async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf-8");
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

/**
 * Sends a JSON HTTP response with permissive CORS headers for local terminal views.
 *
 * @param res Outgoing HTTP response.
 * @param statusCode HTTP status code.
 * @param payload Serializable JSON payload.
 */
function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown
): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

/**
 * Builds the unified terminal state payload combining replay, order flow, paper account, and analytics.
 *
 * @returns Complete terminal snapshot for UI rendering.
 */
function buildTerminalPayload(): Record<string, unknown> {
  const replayState = replayEngine.getVisibleState();
  const accountState = paperEngine.getAccountState();
  const calendar = buildTrainingCalendar(accountState.journal);
  const analytics = computePerformanceAnalytics(accountState.journal);
  return {
    replay: replayState,
    account: accountState,
    calendar,
    analytics,
    downloads: downloadManager.listJobs()
  };
}

/**
 * Creates the HTTP server instance handling REST API calls and static terminal assets.
 *
 * @returns Configured Node HTTP server.
 */
export function createTerminalServer(): http.Server {
  return http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = parsedUrl.pathname;

    // 1. Exchange Catalog API
    if (req.method === "GET" && pathname === "/api/exchanges") {
      sendJson(res, 200, { exchanges: listExchanges() });
      return;
    }

    // 2. Unified Terminal State API
    if (req.method === "GET" && pathname === "/api/state") {
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 3. Market & Timeframe Switching API
    if (req.method === "POST" && pathname === "/api/market/select") {
      const body = await readJsonBody(req);
      const exchanges = Array.isArray(body.exchanges)
        ? (body.exchanges as string[])
        : ["binancef"];
      const symbol = typeof body.symbol === "string" ? body.symbol : "BTCUSDT";
      const timeframe =
        typeof body.timeframe === "string" ? body.timeframe : "1m";

      replayEngine.loadDataset(exchanges, symbol, timeframe);
      const state = replayEngine.getVisibleState();
      paperEngine.onMarketStep(
        state.activeCandle,
        state.dom,
        state.isReplayActive,
        replayEngine.getActualReplayDate()
      );
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 4. Timeframe-Only Sync Switch API
    if (req.method === "POST" && pathname === "/api/market/timeframe") {
      const body = await readJsonBody(req);
      const timeframe =
        typeof body.timeframe === "string" ? body.timeframe : "1m";
      replayEngine.setTimeframe(timeframe);
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 5. Historical Market Replay Control API
    if (req.method === "POST" && pathname === "/api/replay/control") {
      const body = await readJsonBody(req);
      const action =
        typeof body.action === "string"
          ? (body.action as
              | "play"
              | "pause"
              | "resume"
              | "step_forward"
              | "step_backward"
              | "set_speed"
              | "reveal_date")
          : "step_forward";
      const speed =
        typeof body.speed === "number" ? body.speed : undefined;

      const state = replayEngine.controlReplay(action, speed);
      paperEngine.onMarketStep(
        state.activeCandle,
        state.dom,
        state.isReplayActive,
        replayEngine.getActualReplayDate()
      );
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 6. Blind Random Historical Day Generator API
    if (req.method === "POST" && pathname === "/api/replay/random") {
      const body = await readJsonBody(req);
      const state = replayEngine.generateRandomBlindDay({
        exchanges: Array.isArray(body.exchanges)
          ? (body.exchanges as string[])
          : undefined,
        symbol: typeof body.symbol === "string" ? body.symbol : undefined,
        timeframe:
          typeof body.timeframe === "string" ? body.timeframe : undefined,
        startDate:
          typeof body.startDate === "string" ? body.startDate : undefined,
        endDate: typeof body.endDate === "string" ? body.endDate : undefined
      });
      paperEngine.onMarketStep(
        state.activeCandle,
        state.dom,
        true,
        replayEngine.getActualReplayDate()
      );
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 7. Paper Trading Order Submission API
    if (req.method === "POST" && pathname === "/api/orders/submit") {
      const body = await readJsonBody(req);
      const state = replayEngine.getVisibleState();
      const order = paperEngine.submitOrder(
        {
          exchange:
            typeof body.exchange === "string"
              ? body.exchange
              : state.exchangeList[0],
          symbol:
            typeof body.symbol === "string" ? body.symbol : state.symbol,
          side: body.side === "sell" ? "sell" : "buy",
          type:
            typeof body.type === "string"
              ? (body.type as "market" | "limit" | "stop")
              : "market",
          quantity: Number(body.quantity ?? 0.25),
          price: body.price ? Number(body.price) : undefined,
          stopPrice: body.stopPrice ? Number(body.stopPrice) : undefined,
          leverage: Number(body.leverage ?? 5),
          stopLoss: body.stopLoss ? Number(body.stopLoss) : undefined,
          takeProfitLevels: body.takeProfit
            ? [Number(body.takeProfit)]
            : undefined,
          strategy:
            typeof body.strategy === "string"
              ? body.strategy
              : "OrderFlow-Cluster"
        },
        state.activeCandle,
        state.dom,
        state.isReplayActive,
        replayEngine.getActualReplayDate()
      );
      sendJson(res, 200, { order, ...buildTerminalPayload() });
      return;
    }

    // 8. Cancel Order or Cancel All Orders API
    if (req.method === "POST" && pathname === "/api/orders/cancel") {
      const body = await readJsonBody(req);
      if (body.all === true) {
        paperEngine.cancelAllOrders();
      } else if (typeof body.orderId === "string") {
        paperEngine.cancelOrder(body.orderId);
      }
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 9. Position Close / Partial Close API
    if (req.method === "POST" && pathname === "/api/positions/close") {
      const body = await readJsonBody(req);
      const state = replayEngine.getVisibleState();
      const fraction = Number(body.fraction ?? 1.0);
      if (typeof body.positionId === "string") {
        paperEngine.closePosition(
          body.positionId,
          fraction,
          state.activeCandle,
          state.dom
        );
      } else {
        for (const p of paperEngine.getAccountState().positions) {
          paperEngine.closePosition(
            p.id,
            fraction,
            state.activeCandle,
            state.dom
          );
        }
      }
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 10. Export CSV / JSON & Import API
    if (req.method === "GET" && pathname === "/api/export/csv") {
      const csv = exportJournalToCsv(paperEngine.getAccountState().journal);
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="trading_ohye_journal.csv"'
      });
      res.end(csv);
      return;
    }

    if (req.method === "GET" && pathname === "/api/export/json") {
      sendJson(res, 200, {
        exportedAt: new Date().toISOString(),
        ...buildTerminalPayload()
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/import/csv") {
      const body = await readJsonBody(req);
      if (typeof body.csv === "string") {
        const entries = importJournalFromCsv(body.csv);
        paperEngine.importJournalEntries(entries);
      }
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 11. Historical Data Download Manager API
    if (req.method === "POST" && pathname === "/api/downloads") {
      const body = await readJsonBody(req);
      if (typeof body.action === "string" && typeof body.jobId === "string") {
        downloadManager.controlJob(
          body.jobId,
          body.action as "pause" | "resume" | "cancel" | "delete"
        );
      } else {
        downloadManager.startDownload(
          typeof body.exchange === "string" ? body.exchange : "binancef",
          typeof body.symbol === "string" ? body.symbol : "BTCUSDT",
          typeof body.startDate === "string" ? body.startDate : "2026-01-01",
          typeof body.endDate === "string" ? body.endDate : "2026-03-31",
          ["candles", "trades", "ticks", "orderbook"]
        );
      }
      sendJson(res, 200, buildTerminalPayload());
      return;
    }

    // 12. Automated QA Verification Suite API
    if (req.method === "GET" && pathname === "/api/qa") {
      sendJson(res, 200, { results: runQaVerificationDashboard() });
      return;
    }

    // Static Asset Serving
    const safePath =
      pathname === "/"
        ? "index.html"
        : pathname.replace(/^\/+/, "").replace(/\.\./g, "");
    const fullPath = path.join(PUBLIC_DIR, safePath);

    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8"
      };
      res.writeHead(200, {
        "Content-Type": mimeMap[ext] ?? "application/octet-stream"
      });
      res.end(fs.readFileSync(fullPath));
      return;
    }

    sendJson(res, 404, { error: "Endpoint not found" });
  });
}

/*
 * [Direct Execution Entry]
 *
 * Starts the HTTP listener when server.js is executed as the main process.
 */
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createTerminalServer();
  server.listen(port, () => {
    console.log(`trading_ohye terminal server listening on http://localhost:${port}`);
  });
}
