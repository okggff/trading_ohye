/*
 * [Terminal Client Controller]
 *
 * Renders the HTML5 Canvas candlestick, Heikin Ashi, Footprint,
 * Volume Profile (POC, VAH, VAL), Bookmap Liquidity Heatmap,
 * Volume Bubbles, CVD sub-chart, DOM ladder, and keyboard shortcuts.
 */

const stateStore = {
  exchangesCatalog: [],
  selectedExchanges: ["binancef"],
  terminal: null,
  qaResults: [],
  playTimer: null
};

/**
 * Fetches JSON from a terminal backend endpoint.
 *
 * @param url Target API path.
 * @param options Optional fetch configuration.
 * @returns Parsed JSON response object.
 */
async function apiCall(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  return res.json();
}

/**
 * Initializes the terminal interface, loads exchange catalog, and binds controls.
 */
async function initTerminal() {
  const exRes = await apiCall("/api/exchanges");
  stateStore.exchangesCatalog = exRes.exchanges || [];
  renderExchangeModal();

  await refreshTerminalState();
  const qaRes = await apiCall("/api/qa");
  stateStore.qaResults = qaRes.results || [];
  renderQaTable();

  bindEventListeners();
  window.addEventListener("resize", () => renderCharts());
}

/**
 * Pulls the latest synchronized state from the backend and updates all views.
 */
async function refreshTerminalState() {
  stateStore.terminal = await apiCall("/api/state");
  renderHeaderAndTelemetry();
  renderCharts();
  renderDomLadder();
  renderPositionsAndOrders();
  renderOrderFlowTables();
  renderJournalAndAnalytics();
  renderCalendarHeatmap();
  renderDownloadsTable();
}

/**
 * Updates header provenance badges, active venue labels, and bar telemetry.
 */
function renderHeaderAndTelemetry() {
  if (!stateStore.terminal) return;
  const { replay, account } = stateStore.terminal;
  const provBadge = document.getElementById("badge-provenance");
  provBadge.textContent = `${replay.provenance} DATA`;
  provBadge.className =
    "badge " +
    (replay.provenance === "REAL"
      ? "provenance-real"
      : replay.provenance === "AGGREGATED"
        ? "provenance-aggregated"
        : "provenance-unavailable");

  document.getElementById("badge-active-venues").textContent =
    replay.exchangeList.join(" + ").toUpperCase();
  document.getElementById("replay-status-text").textContent =
    `${replay.revealedReplayDate} | Bar ${replay.cursorIndex + 1}/${replay.totalBarsInDataset} (${replay.totalHiddenFutureBars} Hidden)`;
  document.getElementById("account-equity-badge").textContent =
    `$${account.equity.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

  const c = replay.activeCandle;
  const vp = replay.volumeProfile;
  document.getElementById("chart-telemetry").innerHTML = `
    <span><b>${replay.symbol}</b> (${replay.timeframe})</span>
    <span>O: ${c.open.toFixed(2)}</span>
    <span>H: ${c.high.toFixed(2)}</span>
    <span>L: ${c.low.toFixed(2)}</span>
    <span>C: <b>${c.close.toFixed(2)}</b></span>
    <span>Vol: ${c.volume.toFixed(2)}</span>
    <span style="color:${c.delta >= 0 ? "#10b981" : "#ef4444"}">Delta: ${c.delta.toFixed(2)}</span>
    <span>CVD: ${c.cumulativeDelta.toFixed(2)}</span>
    <span style="color:#f59e0b">POC: ${vp.poc.toFixed(2)}</span>
    <span style="color:#8b5cf6">VAH: ${vp.vah.toFixed(2)} / VAL: ${vp.val.toFixed(2)}</span>
    <span>OI: ${c.openInterest.toFixed(0)}</span>
    <span>Funding: ${(c.fundingRate * 100).toFixed(4)}%</span>
  `;
}

/**
 * Renders the primary multi-mode chart canvas and the synchronized CVD sub-canvas.
 */
function renderCharts() {
  if (!stateStore.terminal) return;
  const { replay } = stateStore.terminal;
  const canvas = document.getElementById("main-chart-canvas");
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = Math.max(300, rect.width);
  canvas.height = Math.max(200, rect.height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0b0e14";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const candles = replay.visibleCandles.slice(-45);
  if (candles.length === 0) {
    ctx.fillStyle = "#ef4444";
    ctx.font = "14px monospace";
    ctx.fillText(
      "UNAVAILABLE DATA: Selected venue has no active historical feed.",
      30,
      50
    );
    return;
  }

  const mode = document.getElementById("select-chart-mode").value;
  const showVwap = document.getElementById("chk-vwap").checked;
  const showBubbles = document.getElementById("chk-bubbles").checked;

  const minPrice = Math.min(...candles.map((c) => c.low), replay.volumeProfile.val) * 0.9995;
  const maxPrice = Math.max(...candles.map((c) => c.high), replay.volumeProfile.vah) * 1.0005;
  const padTop = 18;
  const padBot = 22;
  const padRight = 95;
  const plotW = canvas.width - padRight - 10;
  const plotH = canvas.height - padTop - padBot;

  const priceToY = (p) =>
    padTop + plotH - ((p - minPrice) / Math.max(0.0001, maxPrice - minPrice)) * plotH;

  // 1. Horizontal Grid & Price Axis
  ctx.strokeStyle = "#1a2232";
  ctx.fillStyle = "#8b9bb4";
  ctx.font = "11px monospace";
  for (let i = 0; i <= 6; i++) {
    const p = minPrice + ((maxPrice - minPrice) * i) / 6;
    const y = priceToY(p);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(plotW, y);
    ctx.stroke();
    ctx.fillText(p.toFixed(1), plotW + 8, y + 4);
  }

  // 2. Bookmap Liquidity Heatmap Background (if enabled or heatmap mode)
  if (mode === "heatmap" && replay.liquidityHeatmap.priceLevels.length > 0) {
    const hm = replay.liquidityHeatmap;
    const colW = plotW / Math.max(1, hm.columns.length);
    const rowH = Math.max(3, plotH / Math.max(1, hm.priceLevels.length));
    hm.columns.forEach((col, cIdx) => {
      col.intensities.forEach((intensity, rIdx) => {
        const y = priceToY(hm.priceLevels[rIdx]);
        const r = Math.floor(intensity * 245);
        const g = Math.floor(intensity * 158);
        const b = Math.floor(80 + (1 - intensity) * 140);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.15 + intensity * 0.45})`;
        ctx.fillRect(cIdx * colW, y - rowH / 2, colW + 1, rowH);
      });
    });
  }

  // 3. Visible Range Volume Profile Right-Side Histogram + POC / VAH / VAL Lines
  const vp = replay.volumeProfile;
  if (vp.bins.length > 0) {
    const maxBinVol = Math.max(...vp.bins.map((b) => b.totalVolume), 1);
    for (const bin of vp.bins) {
      const y = priceToY(bin.price);
      const barW = (bin.totalVolume / maxBinVol) * 75;
      ctx.fillStyle = bin.isPoc
        ? "rgba(245, 158, 11, 0.55)"
        : bin.inValueArea
          ? "rgba(139, 92, 246, 0.32)"
          : "rgba(59, 130, 246, 0.18)";
      ctx.fillRect(plotW - barW, y - 3, barW, 6);
    }

    // POC, VAH, VAL Horizontal Reference Lines
    const drawLevelLine = (price, color, label) => {
      const y = priceToY(price);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(label, 8, y - 4);
      ctx.lineWidth = 1;
    };
    drawLevelLine(vp.poc, "#f59e0b", `POC ${vp.poc.toFixed(1)}`);
    drawLevelLine(vp.vah, "#8b5cf6", `VAH ${vp.vah.toFixed(1)}`);
    drawLevelLine(vp.val, "#8b5cf6", `VAL ${vp.val.toFixed(1)}`);
  }

  // 4. Candlesticks / Hollow / Heikin Ashi / Footprint Clusters
  const stepX = plotW / Math.max(1, candles.length);
  const candleW = Math.max(4, stepX * 0.64);

  candles.forEach((c, idx) => {
    const xCenter = idx * stepX + stepX / 2;
    let drawOpen = c.open;
    let drawClose = c.close;
    let drawHigh = c.high;
    let drawLow = c.low;

    if (mode === "heikin" && idx > 0) {
      const prev = candles[idx - 1];
      drawClose = (c.open + c.high + c.low + c.close) / 4;
      drawOpen = (prev.open + prev.close) / 2;
    }

    const isBull = drawClose >= drawOpen;
    const color = isBull ? "#10b981" : "#ef4444";
    const yHigh = priceToY(drawHigh);
    const yLow = priceToY(drawLow);
    const yOpen = priceToY(drawOpen);
    const yClose = priceToY(drawClose);

    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(xCenter, yHigh);
    ctx.lineTo(xCenter, yLow);
    ctx.stroke();

    const topY = Math.min(yOpen, yClose);
    const bodyH = Math.max(2, Math.abs(yClose - yOpen));

    if (mode === "hollow" && isBull) {
      ctx.strokeStyle = color;
      ctx.strokeRect(xCenter - candleW / 2, topY, candleW, bodyH);
    } else {
      ctx.fillStyle = mode === "footprint" ? "rgba(255,255,255,0.12)" : color;
      ctx.fillRect(xCenter - candleW / 2, topY, candleW, bodyH);
    }

    if (mode === "footprint" && stepX >= 14) {
      ctx.font = "9px monospace";
      for (const fp of c.footprint.slice(0, 5)) {
        const fy = priceToY(fp.price);
        ctx.fillStyle = fp.buyImbalance
          ? "#10b981"
          : fp.sellImbalance
            ? "#ef4444"
            : "#cbd5e1";
        ctx.fillText(
          `${fp.bidVolume.toFixed(0)}x${fp.askVolume.toFixed(0)}`,
          xCenter - candleW / 2,
          fy
        );
      }
    }
  });

  // 5. Volume Bubbles Overlay
  if (showBubbles) {
    candles.forEach((c, idx) => {
      if (c.volume >= 18) {
        const xCenter = idx * stepX + stepX / 2;
        const y = priceToY(c.close);
        const radius = Math.min(18, 4 + c.volume * 0.28);
        ctx.beginPath();
        ctx.arc(xCenter, y, radius, 0, Math.PI * 2);
        ctx.fillStyle =
          c.delta >= 0
            ? "rgba(16, 185, 129, 0.38)"
            : "rgba(239, 68, 68, 0.38)";
        ctx.fill();
        ctx.strokeStyle = c.delta >= 0 ? "#10b981" : "#ef4444";
        ctx.stroke();
      }
    });
  }

  // 6. VWAP and EMA20 Overlays
  if (showVwap && replay.indicators.vwap.length > 0) {
    const vwapSlice = replay.indicators.vwap.slice(-candles.length);
    const emaSlice = replay.indicators.ema20.slice(-candles.length);

    const drawLineSeries = (arr, stroke) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      arr.forEach((val, idx) => {
        const x = idx * stepX + stepX / 2;
        const y = priceToY(val);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.lineWidth = 1;
    };

    drawLineSeries(vwapSlice, "#38bdf8");
    drawLineSeries(emaSlice, "#f43f5e");
  }

  renderCvdSubChart(candles, plotW);
}

/**
 * Renders the Cumulative Volume Delta (CVD) histogram sub-chart.
 *
 * @param candles Visible candle subset.
 * @param plotW Horizontal plotting width matching the main chart.
 */
function renderCvdSubChart(candles, plotW) {
  const canvas = document.getElementById("cvd-chart-canvas");
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = Math.max(300, rect.width);
  canvas.height = Math.max(55, rect.height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0b0e14";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (candles.length === 0) return;
  const maxAbsDelta = Math.max(...candles.map((c) => Math.abs(c.delta)), 1);
  const midY = canvas.height / 2;
  const stepX = plotW / candles.length;

  ctx.strokeStyle = "#232c3d";
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(plotW, midY);
  ctx.stroke();

  candles.forEach((c, idx) => {
    const x = idx * stepX + stepX * 0.2;
    const w = Math.max(3, stepX * 0.6);
    const h = (Math.abs(c.delta) / maxAbsDelta) * (midY - 8);
    ctx.fillStyle = c.delta >= 0 ? "#10b981" : "#ef4444";
    if (c.delta >= 0) {
      ctx.fillRect(x, midY - h, w, h);
    } else {
      ctx.fillRect(x, midY, w, h);
    }
  });

  ctx.fillStyle = "#8b9bb4";
  ctx.font = "10px monospace";
  ctx.fillText("VOLUME DELTA & CVD", 8, 12);
}

/**
 * Renders the Depth of Market (DOM) ladder and liquidity walls.
 */
function renderDomLadder() {
  if (!stateStore.terminal) return;
  const { dom } = stateStore.terminal.replay;
  const imbBadge = document.getElementById("dom-imbalance-badge");
  imbBadge.textContent = `Imb ${dom.imbalancePercent > 0 ? "+" : ""}${dom.imbalancePercent}%`;

  const container = document.getElementById("dom-ladder");
  container.innerHTML = dom.levels
    .slice(0, 16)
    .map(
      (l) => `
      <div class="dom-row ${l.isLiquidityWall ? "dom-wall" : ""}">
        <span class="dom-bid">${l.bidSize > 0 ? l.bidSize.toFixed(2) : ""}</span>
        <span class="dom-price">${l.price.toFixed(1)}</span>
        <span class="dom-ask">${l.askSize > 0 ? l.askSize.toFixed(2) : ""}</span>
      </div>
    `
    )
    .join("");
}

/**
 * Renders active paper-trading positions and queue-checked open orders.
 */
function renderPositionsAndOrders() {
  if (!stateStore.terminal) return;
  const { positions, openOrders } = stateStore.terminal.account;

  const posBody = document.querySelector("#table-positions tbody");
  posBody.innerHTML =
    positions.length === 0
      ? `<tr><td colspan="8">No active paper positions. Use Buy/Sell or hotkeys (B/S).</td></tr>`
      : positions
          .map(
            (p) => `
        <tr>
          <td>${p.symbol} (${p.leverage}x)</td>
          <td style="color:${p.side === "long" ? "#10b981" : "#ef4444"}">${p.side.toUpperCase()}</td>
          <td>${p.quantity}</td>
          <td>${p.entryPrice.toFixed(2)}</td>
          <td>${p.markPrice.toFixed(2)}</td>
          <td>${p.liquidationPrice.toFixed(2)}</td>
          <td style="color:${p.unrealizedPnl >= 0 ? "#10b981" : "#ef4444"}">$${p.unrealizedPnl.toFixed(2)}</td>
          <td>
            <button class="btn-header" onclick="closePositionFraction('${p.id}', 0.5)">50%</button>
            <button class="btn-header" onclick="closePositionFraction('${p.id}', 1.0)">Close</button>
          </td>
        </tr>
      `
          )
          .join("");

  const ordBody = document.querySelector("#table-orders tbody");
  ordBody.innerHTML =
    openOrders.length === 0
      ? `<tr><td colspan="8">No open resting limit or stop orders.</td></tr>`
      : openOrders
          .map(
            (o) => `
        <tr>
          <td>${o.id}</td>
          <td>${o.side.toUpperCase()}</td>
          <td>${o.type}</td>
          <td>${o.price.toFixed(2)}</td>
          <td>${o.filledQuantity}/${o.quantity}</td>
          <td>${o.queueAheadVolume}</td>
          <td>${o.status}</td>
          <td><button class="btn-header" onclick="cancelSingleOrder('${o.id}')">Cancel</button></td>
        </tr>
      `
          )
          .join("");
}

/**
 * Renders the active bar Bid x Ask Footprint table and Volume Profile table.
 */
function renderOrderFlowTables() {
  if (!stateStore.terminal) return;
  const { activeCandle, volumeProfile } = stateStore.terminal.replay;

  const fpBody = document.querySelector("#table-footprint tbody");
  fpBody.innerHTML = (activeCandle.footprint || [])
    .slice()
    .reverse()
    .map(
      (fp) => `
      <tr>
        <td>${fp.price.toFixed(2)}</td>
        <td style="color:#ef4444">${fp.bidVolume.toFixed(3)}</td>
        <td style="color:#10b981">${fp.askVolume.toFixed(3)}</td>
        <td style="color:${fp.delta >= 0 ? "#10b981" : "#ef4444"}">${fp.delta.toFixed(3)}</td>
        <td>
          ${fp.buyImbalance ? '<span class="badge provenance-real">BUY IMB</span>' : ""}
          ${fp.sellImbalance ? '<span class="badge provenance-unavailable">SELL IMB</span>' : ""}
          ${fp.absorption ? '<span class="badge provenance-aggregated">ABSORPTION</span>' : ""}
        </td>
      </tr>
    `
    )
    .join("");

  document.getElementById("profile-summary-metrics").innerHTML = `
    <span>POC: ${volumeProfile.poc.toFixed(2)}</span>
    <span>Delta POC: ${volumeProfile.deltaPoc.toFixed(2)}</span>
    <span>VAH: ${volumeProfile.vah.toFixed(2)}</span>
    <span>VAL: ${volumeProfile.val.toFixed(2)}</span>
    <span>Naked POCs: ${volumeProfile.nakedPocLevels.slice(0, 3).join(", ") || "None"}</span>
  `;

  const vpBody = document.querySelector("#table-profile tbody");
  vpBody.innerHTML = (volumeProfile.bins || [])
    .slice()
    .reverse()
    .slice(0, 15)
    .map(
      (b) => `
      <tr>
        <td>${b.price.toFixed(2)}</td>
        <td>${b.totalVolume.toFixed(2)}</td>
        <td>${b.buyVolume.toFixed(2)}</td>
        <td>${b.sellVolume.toFixed(2)}</td>
        <td style="color:${b.delta >= 0 ? "#10b981" : "#ef4444"}">${b.delta.toFixed(2)}</td>
        <td>
          ${b.isPoc ? "<b>POC</b> " : ""}
          ${b.inValueArea ? "VA " : ""}
          ${b.isHvn ? "HVN " : ""}
          ${b.isLvn ? "LVN" : ""}
        </td>
      </tr>
    `
    )
    .join("");
}

/**
 * Renders the automated Trade Journal and Portfolio Performance Analytics KPIs.
 */
function renderJournalAndAnalytics() {
  if (!stateStore.terminal) return;
  const { analytics, account } = stateStore.terminal;

  document.getElementById("analytics-kpi-strip").innerHTML = `
    <span>Trades: <b>${analytics.totalTrades}</b></span>
    <span>Win Rate: <b>${analytics.winRate}%</b></span>
    <span>Profit Factor: <b>${analytics.profitFactor}</b></span>
    <span>Avg R: <b>${analytics.averageR}R</b></span>
    <span>Expectancy: <b>$${analytics.expectancy}</b></span>
    <span>Net PnL: <b style="color:${analytics.netPnl >= 0 ? "#10b981" : "#ef4444"}">$${analytics.netPnl}</b></span>
    <span>Max DD: <b>$${analytics.maxDrawdown}</b></span>
  `;

  const tbody = document.querySelector("#table-journal tbody");
  tbody.innerHTML =
    account.journal.length === 0
      ? `<tr><td colspan="12">No completed trades recorded yet.</td></tr>`
      : account.journal
          .slice()
          .reverse()
          .map(
            (j) => `
        <tr>
          <td>${j.id}</td>
          <td>${j.exchange}</td>
          <td>${j.symbol}</td>
          <td>${j.side.toUpperCase()}</td>
          <td>${j.entryPrice.toFixed(2)}</td>
          <td>${j.exitPrice.toFixed(2)}</td>
          <td>${j.quantity}</td>
          <td>$${j.fees.toFixed(2)}</td>
          <td>$${j.slippage.toFixed(2)}</td>
          <td style="color:${j.netPnl >= 0 ? "#10b981" : "#ef4444"}">$${j.netPnl.toFixed(2)}</td>
          <td>${j.rMultiple}R</td>
          <td>${j.isReplay ? `REPLAY (${j.replayDate})` : "LIVE PAPER"}</td>
        </tr>
      `
          )
          .join("");
}

/**
 * Renders the Trading Training Calendar daily heatmap cards.
 */
function renderCalendarHeatmap() {
  if (!stateStore.terminal) return;
  const { calendar } = stateStore.terminal;
  const grid = document.getElementById("calendar-heatmap-grid");

  if (calendar.length === 0) {
    grid.innerHTML = `<p>Complete at least one paper or replay trade to populate the training calendar heatmap.</p>`;
    return;
  }

  grid.innerHTML = calendar
    .map(
      (d) => `
      <div class="calendar-card" style="border-left: 4px solid ${d.netPnl >= 0 ? "#10b981" : "#ef4444"}">
        <h4>${d.date} ${d.isReplaySession ? "(Replay)" : "(Live)"}</h4>
        <p>Net PnL: <b style="color:${d.netPnl >= 0 ? "#10b981" : "#ef4444"}">$${d.netPnl.toFixed(2)}</b></p>
        <p>Trades: ${d.totalTrades} (${d.winRate}% Win)</p>
        <p>PF: ${d.profitFactor} | Avg R: ${d.averageR}R</p>
      </div>
    `
    )
    .join("");
}

/**
 * Renders the local Historical Data Download Manager jobs table.
 */
function renderDownloadsTable() {
  if (!stateStore.terminal) return;
  const { downloads } = stateStore.terminal;
  const tbody = document.querySelector("#table-downloads tbody");
  tbody.innerHTML = downloads
    .map(
      (d) => `
      <tr>
        <td>${d.id}</td>
        <td>${d.exchange}</td>
        <td>${d.symbol}</td>
        <td>${d.startDate} to ${d.endDate}</td>
        <td>${d.dataTypes.join(", ")}</td>
        <td>${d.recordsCount.toLocaleString()}</td>
        <td>${d.duplicatesRemoved}</td>
        <td><span class="badge provenance-real">${d.status.toUpperCase()} (${d.progressPercent}%)</span></td>
      </tr>
    `
    )
    .join("");
}

/**
 * Renders the Automated QA Verification Dashboard table.
 */
function renderQaTable() {
  const tbody = document.querySelector("#table-qa tbody");
  tbody.innerHTML = stateStore.qaResults
    .map(
      (r) => `
      <tr>
        <td>${r.id}</td>
        <td>${r.category}</td>
        <td>${r.name}</td>
        <td>
          <span class="badge ${r.status === "passed" ? "provenance-real" : "provenance-aggregated"}">
            ${r.status.toUpperCase()}
          </span>
        </td>
        <td>${r.details}</td>
      </tr>
    `
    )
    .join("");
}

/**
 * Builds the 3-column Exchange Selection Modal (Spot, Futures, Coin Perpetuals).
 */
function renderExchangeModal() {
  const categories = ["Spot", "Futures", "Coin Perpetuals"];
  const container = document.getElementById("exchange-columns-container");

  container.innerHTML = categories
    .map((cat) => {
      const venues = stateStore.exchangesCatalog.filter((e) => e.category === cat);
      return `
        <div class="exchange-col">
          <h4>${cat}</h4>
          <label class="exchange-item">
            <span><input type="checkbox" onchange="toggleCategoryVenues('${cat}', this.checked)" /> <b>All ${cat}</b></span>
          </label>
          <hr style="border-color:#232c3d;margin:4px 0" />
          ${venues
            .map(
              (v) => `
            <label class="exchange-item">
              <span>
                <input
                  type="checkbox"
                  class="chk-venue"
                  data-category="${cat}"
                  value="${v.id}"
                  ${stateStore.selectedExchanges.includes(v.id) ? "checked" : ""}
                />
                ${v.name}
              </span>
              <span class="badge ${v.connected ? "provenance-real" : "provenance-unavailable"}">
                ${v.connected ? "ONLINE" : "NO FEED"}
              </span>
            </label>
          `
            )
            .join("")}
        </div>
      `;
    })
    .join("");
}

window.toggleCategoryVenues = function (category, checked) {
  document
    .querySelectorAll(`.chk-venue[data-category="${category}"]`)
    .forEach((el) => {
      el.checked = checked;
    });
};

window.closePositionFraction = async function (positionId, fraction) {
  await apiCall("/api/positions/close", {
    method: "POST",
    body: JSON.stringify({ positionId, fraction })
  });
  await refreshTerminalState();
};

window.cancelSingleOrder = async function (orderId) {
  await apiCall("/api/orders/cancel", {
    method: "POST",
    body: JSON.stringify({ orderId })
  });
  await refreshTerminalState();
};

/**
 * Binds UI buttons, tabs, replay timers, and keyboard shortcuts.
 */
function bindEventListeners() {
  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
    });
  });

  // Exchange Modal
  document.getElementById("btn-open-exchanges").addEventListener("click", () => {
    document.getElementById("modal-exchanges").classList.remove("hidden");
  });
  document.getElementById("btn-close-exchanges").addEventListener("click", () => {
    document.getElementById("modal-exchanges").classList.add("hidden");
  });
  document.getElementById("btn-apply-exchanges").addEventListener("click", async () => {
    const selected = Array.from(document.querySelectorAll(".chk-venue:checked")).map(
      (el) => el.value
    );
    stateStore.selectedExchanges = selected.length > 0 ? selected : ["binancef"];
    document.getElementById("modal-exchanges").classList.add("hidden");
    await apiCall("/api/market/select", {
      method: "POST",
      body: JSON.stringify({
        exchanges: stateStore.selectedExchanges,
        symbol: document.getElementById("select-symbol").value,
        timeframe: document.getElementById("select-timeframe").value
      })
    });
    await refreshTerminalState();
  });

  // Symbol & Timeframe
  document.getElementById("select-symbol").addEventListener("change", async (e) => {
    await apiCall("/api/market/select", {
      method: "POST",
      body: JSON.stringify({
        exchanges: stateStore.selectedExchanges,
        symbol: e.target.value,
        timeframe: document.getElementById("select-timeframe").value
      })
    });
    await refreshTerminalState();
  });

  document.getElementById("select-timeframe").addEventListener("change", async (e) => {
    await apiCall("/api/market/timeframe", {
      method: "POST",
      body: JSON.stringify({ timeframe: e.target.value })
    });
    await refreshTerminalState();
  });

  document.getElementById("select-chart-mode").addEventListener("change", () => renderCharts());
  document.getElementById("chk-vwap").addEventListener("change", () => renderCharts());
  document.getElementById("chk-bubbles").addEventListener("change", () => renderCharts());

  // Replay Controls
  document.getElementById("btn-random-day").addEventListener("click", async () => {
    await apiCall("/api/replay/random", {
      method: "POST",
      body: JSON.stringify({
        exchanges: stateStore.selectedExchanges,
        symbol: document.getElementById("select-symbol").value,
        timeframe: document.getElementById("select-timeframe").value
      })
    });
    await refreshTerminalState();
  });

  document.getElementById("btn-step-fwd").addEventListener("click", async () => {
    await apiCall("/api/replay/control", {
      method: "POST",
      body: JSON.stringify({ action: "step_forward" })
    });
    await refreshTerminalState();
  });

  document.getElementById("btn-step-back").addEventListener("click", async () => {
    await apiCall("/api/replay/control", {
      method: "POST",
      body: JSON.stringify({ action: "step_backward" })
    });
    await refreshTerminalState();
  });

  const togglePlayPause = async () => {
    const btn = document.getElementById("btn-play-pause");
    if (stateStore.playTimer) {
      clearInterval(stateStore.playTimer);
      stateStore.playTimer = null;
      btn.textContent = "Play";
      await apiCall("/api/replay/control", {
        method: "POST",
        body: JSON.stringify({ action: "pause" })
      });
    } else {
      const speed = Number(document.getElementById("select-speed").value || 1);
      btn.textContent = "Pause";
      stateStore.playTimer = setInterval(async () => {
        await apiCall("/api/replay/control", {
          method: "POST",
          body: JSON.stringify({ action: "step_forward" })
        });
        await refreshTerminalState();
      }, Math.max(80, Math.floor(800 / speed)));
    }
  };

  document.getElementById("btn-play-pause").addEventListener("click", togglePlayPause);

  // Order Submission
  const submitPaperOrder = async (side) => {
    const type = document.getElementById("ord-type").value;
    const quantity = Number(document.getElementById("ord-qty").value || 0.25);
    const priceVal = document.getElementById("ord-price").value;
    const leverage = Number(document.getElementById("ord-leverage").value || 5);
    const slVal = document.getElementById("ord-sl").value;
    const tpVal = document.getElementById("ord-tp").value;

    await apiCall("/api/orders/submit", {
      method: "POST",
      body: JSON.stringify({
        side,
        type,
        quantity,
        price: priceVal ? Number(priceVal) : undefined,
        leverage,
        stopLoss: slVal ? Number(slVal) : undefined,
        takeProfit: tpVal ? Number(tpVal) : undefined
      })
    });
    await refreshTerminalState();
  };

  document.getElementById("btn-buy").addEventListener("click", () => submitPaperOrder("buy"));
  document.getElementById("btn-sell").addEventListener("click", () => submitPaperOrder("sell"));

  document.getElementById("btn-flatten").addEventListener("click", async () => {
    await apiCall("/api/positions/close", {
      method: "POST",
      body: JSON.stringify({ fraction: 1.0 })
    });
    await refreshTerminalState();
  });

  document.getElementById("btn-cancel-all").addEventListener("click", async () => {
    await apiCall("/api/orders/cancel", {
      method: "POST",
      body: JSON.stringify({ all: true })
    });
    await refreshTerminalState();
  });

  document.getElementById("btn-download-new").addEventListener("click", async () => {
    await apiCall("/api/downloads", {
      method: "POST",
      body: JSON.stringify({
        exchange: stateStore.selectedExchanges[0],
        symbol: document.getElementById("select-symbol").value,
        startDate: "2026-01-01",
        endDate: "2026-03-31"
      })
    });
    await refreshTerminalState();
  });

  // Keyboard Shortcuts
  window.addEventListener("keydown", async (e) => {
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      await togglePlayPause();
    } else if (e.code === "ArrowRight") {
      e.preventDefault();
      document.getElementById("btn-step-fwd").click();
    } else if (e.code === "ArrowLeft") {
      e.preventDefault();
      document.getElementById("btn-step-back").click();
    } else if (e.key.toLowerCase() === "b") {
      await submitPaperOrder("buy");
    } else if (e.key.toLowerCase() === "s") {
      await submitPaperOrder("sell");
    } else if (e.key.toLowerCase() === "f") {
      document.getElementById("btn-flatten").click();
    } else if (e.key.toLowerCase() === "c") {
      document.getElementById("btn-cancel-all").click();
    }
  });
}

window.addEventListener("DOMContentLoaded", initTerminal);
