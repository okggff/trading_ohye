# trading_ohye

A desktop trading terminal, order-flow analysis suite, paper-trading execution
simulator, and blind historical market replay platform. The system combines the
charting flexibility of TradingView, the order-book liquidity heatmap
visualization of Bookmap, the footprint and volume profile analytics of ATAS,
and a look-ahead-free historical replay simulator within a containerized Docker
runtime and build environment.

## Table of Contents

- [Core Objectives](#core-objectives)
- [Recommended Technology Stack](#recommended-technology-stack)
- [System Architecture](#system-architecture)
- [Supported Exchanges and Market Selection](#supported-exchanges-and-market-selection)
- [Charting and Timeframe Engine](#charting-and-timeframe-engine)
- [Order Flow and Volume Analytics](#order-flow-and-volume-analytics)
- [Technical Indicators](#technical-indicators)
- [Realistic Paper Trading and Execution Simulation](#realistic-paper-trading-and-execution-simulation)
- [Blind Historical Market Replay](#blind-historical-market-replay)
- [Historical Data Download Manager](#historical-data-download-manager)
- [Trading Calendar, Journal, and Analytics](#trading-calendar-journal-and-analytics)
- [Workspace Layout and Keyboard Shortcuts](#workspace-layout-and-keyboard-shortcuts)
- [Docker Runtime and Setup](#docker-runtime-and-setup)
- [Development Roadmap](#development-roadmap)
- [Automated Testing and Quality Control](#automated-testing-and-quality-control)
- [License](#license)

## Core Objectives

The platform is engineered around seven primary operational priorities.

1. Smooth, low-latency chart rendering across large historical tick and candle
   datasets without frame drops or excessive memory consumption.
2. Verifiable historical and real-time market data ingestion with strict
   provenance labeling that distinguishes real market records, aggregated
   series, estimated metrics, simulated values, and unavailable features.
3. Comprehensive order-flow tooling including bid-ask footprint charts, Volume
   Profile, Delta Profile, Cumulative Volume Delta (CVD, the running sum of net
   buying and selling pressure), Depth of Market (DOM, the ladder of resting
   limit orders by price level), volume bubbles, and liquidity heatmaps.
4. Realistic paper trading with exchange-specific maker and taker fees, bid-ask
   spread costs, liquidity-dependent slippage, queue-position estimation,
   funding payments, and leveraged liquidation simulation.
5. Blind random historical day generation and synchronized multi-chart replay
   that prevents look-ahead bias (the accidental exposure of future price,
   volume, or indicator states prior to the active replay timestamp).
6. Integrated training calendar heatmaps, automated trade journaling,
   performance analytics, and full local data ownership via CSV, JSON, Excel,
   and PDF export and import.
7. One-click desktop operation via a Windows installer (`.exe`) and a
   standalone portable executable (`.exe`), backed by a containerized Docker
   runtime and reproducible build pipeline.

## Recommended Technology Stack

To satisfy the strict performance, low-memory, multithreaded data processing,
and Windows desktop packaging requirements while maintaining a reproducible
Docker runtime, a hybrid **Rust + Tauri v2 + TypeScript/WebGL2 + DuckDB** stack
is recommended.

| Layer | Technology | Role |
| --- | --- | --- |
| Core Engine | **Rust** (`tokio`, `rayon`) | Async feeds and replay math |
| Desktop Shell | **Tauri v2** | Windows `.exe` and portable builds |
| UI Framework | **TypeScript**, **React 19** | Dockable multi-panel workspace |
| Charting | **WebGPU / WebGL2** | Heatmap, footprint, and OHLCV |
| Time-Series DB | **DuckDB** + **Parquet** | Columnar tick and book storage |
| State Store | **SQLite** (WAL mode) | Workspaces, journals, and orders |
| Container | **Docker Compose** | Reproducible runtime and packaging |

### Architectural Rationale

- **Rust Core Backend (`tokio`, `rayon`, `tungstenite`)** - Provides memory
  safety without garbage-collection pauses, deterministic multithreading for
  footprint and profile aggregation, and high-throughput WebSocket ingestion.
- **Tauri v2 Desktop Shell** - Produces lightweight native Windows `.exe`
  installers (NSIS and WiX) and standalone portable `.exe` binaries with a
  fraction of the memory footprint of Electron.
- **TypeScript, React 19 (or SolidJS), and Dockview** - Delivers movable,
  resizable, dockable multi-window terminal panels with deterministic state
  synchronization during market replay.
- **WebGPU / WebGL2 and TradingView Lightweight Charts** - Hardware-accelerated
  shaders render high-density Bookmap-style liquidity heatmaps, footprint
  clusters, and volume bubbles at 60+ frames per second (FPS), while Canvas 2D
  renders standard OHLCV series.
- **DuckDB and Apache Parquet** - Embedded columnar analytical storage capable
  of scanning millions of historical trades, order-book snapshots, and OHLCV
  bars locally in milliseconds without external database servers.
- **SQLite (`sqlx` in Write-Ahead Logging mode)** - Persists user workspaces,
  keyboard shortcuts, open paper positions, trade journals, and training
  calendar records safely across upgrades and uninstallation.

### Alternative Stack Options

- **Native C++20 and Qt 6 (with QML and OpenGL/Vulkan)** - Suitable if a
  single-language native desktop executable without a web-view layer is
  preferred, trading slower UI iteration speed for direct native GPU pipeline
  control.
- **Python Quantitative Sidecar (`Polars`, `Numba`, `FastAPI`)** - Suitable as
  an optional containerized microservice inside Docker Compose for custom
  strategy backtesting, vector indicator prototyping, and PDF/Excel report
  generation while keeping the real-time replay and rendering loop in Rust.

## System Architecture

The application architecture decouples the user interface, market data
ingestion, analytical storage, paper-trading execution engine, and historical
replay clock into isolated modules.

```mermaid
flowchart TD
    subgraph Docker["Docker Runtime Environment"]
        Ingest["Data Ingestion & Download Manager (Rust / WebSockets / REST)"]
        Storage["Local Storage Engine (DuckDB + Parquet / SQLite)"]
        Replay["Historical Replay & Clock Synchronizer"]
        Exec["Paper Trading & Execution Simulator"]
        QA["Automated Testing & Verification Suite"]
    end

    subgraph Desktop["Desktop Terminal Interface (Tauri v2 / TypeScript)"]
        Layout["Dockable Multi-Window Workspace"]
        Charts["Candlestick, Footprint, & Heatmap Canvases"]
        DOM["DOM Ladder & Order Entry Panel"]
        Analytics["Training Calendar & Trade Journal"]
    end

    Ingest -->|"Validated Market Data"| Storage
    Storage -->|"Incremental Streams"| Replay
    Replay -->|"Time-Gated Events (No Look-Ahead)"| Charts
    Replay -->|"Order Book & Tick State"| DOM
    Replay -->|"Historical Market Conditions"| Exec
    DOM -->|"Simulated Orders"| Exec
    Exec -->|"Fills, PnL, & Liquidations"| Storage
    Storage -->|"Session & Trade Records"| Analytics
    QA -->|"Regression Verification"| Replay
    QA -->|"Calculation Audits"| Exec
```

### Data Provenance and Integrity Rules

Every data feed, chart overlay, and execution record is tagged with an explicit
provenance state.

- **Real Market Data** - Directly recorded exchange OHLCV bars, tick trades,
  funding rates, open interest, or order-book snapshots.
- **Aggregated Market Data** - Multi-exchange composite feeds or
  higher-timeframe bars derived deterministically from lower-timeframe records.
- **Estimated Values** - Inferred metrics such as limit-order queue position or
  iceberg detection when supported by statistical order-book evidence.
- **Simulated Values** - Paper-trading fills, slippage penalties, latency
  delays, and synthetic liquidation events.
- **Unavailable Features** - Historical tick or L2 order-book visuals where the
  underlying exchange archive does not provide granular historical data. These
  states are explicitly labeled and never fabricated.

## Supported Exchanges and Market Selection

The market selector organizes venues into three distinct categories with
individual checkboxes, an `All` toggle per category, multi-exchange
aggregation, instant search filtering, and live integration-status indicators.

| Category | Supported Venues |
| --- | --- |
| **Spot** | All, Binance, Bitfinex, Bybit, Coinbase, Deribit, Kraken, OKX |
| **Futures (CEX)** | All, BINANCEF, Bitfinex, Bybit, Deribit, OKX |
| **Futures (DEX)** | Extended, Hyperliquid, Hyperliquid XYZ, Lighter |
| **Perpetuals** | All, Binance Inverse, Bybit Inverse, Deribit Inverse |

### Venue Categories and Selection Capabilities

- **Spot Markets** - `All`, `Binance`, `Bitfinex`, `Bybit`, `Coinbase`,
  `Deribit`, `Kraken`, and `OKX`.
- **Futures Markets** - `All`, `Binance Futures (BINANCEF)`,
  `Bitfinex Futures`, `Bybit Futures`, `Deribit Futures`, `Extended`,
  `Hyperliquid`, `Hyperliquid XYZ`, `Lighter`, and `OKX Futures`.
- **Coin Perpetuals** - `All`, `Binance Inverse`, `Bybit Inverse`, and
  `Deribit Inverse`.
- **Selector Behavior** - Supports simultaneous multi-exchange selection, composite
  data aggregation across venues, clear active-exchange chart badges, pair
  filtering (such as `BTCUSDT`, `ETHUSDT`, `SOLUSDT`), seamless exchange
  switching without resetting chart layouts, and verified connection indicators
  with zero simulated exchange feeds.

## Charting and Timeframe Engine

### Chart Types

- Standard Candlesticks and Hollow Candles
- Heikin Ashi
- Line and OHLC Bar Charts
- Bid-Ask Footprint and Cluster Charts
- Volume Candles
- Range Charts (enabled dynamically when underlying tick or trade data exists)

### Supported Timeframes

All timeframes are aggregated deterministically from the most granular
underlying dataset available, with background caching to prevent UI stalls
during timeframe switches.

- **Sub-Minute** - `1s`, `5s`, `10s`, `15s`, `30s`
- **Minute** - `1m`, `2m`, `3m`, `5m`, `10m`, `15m`, `20m`, `30m`, `45m`
- **Hourly** - `1h`, `2h`, `3h`, `4h`, `6h`, `8h`, `12h`
- **Macro** - `1D`, `1W`, `1M`, plus user-defined custom intervals

## Order Flow and Volume Analytics

### Volume Profile Suite

- **Profile Modes** - Fixed Range, Session, Visible Range, Daily, Weekly,
  Monthly, Developing, Composite, and Volume Profile by price.
- **Key Levels** - Point of Control (POC, the price level with the highest
  traded volume), Value Area High (VAH, the upper boundary of the configured
  value area percentage), Value Area Low (VAL, the lower boundary of the value
  area), High Volume Nodes (HVN), Low Volume Nodes (LVN), Naked POC, and
  previous session POC.
- **Customization** - Configurable value-area percentages, color gradients,
  opacity, and histogram distribution display.

### Delta Profile and Volume Tools

- **Delta Profile Modes** - Delta by price, Session Delta Profile, Fixed Range
  Delta Profile, Developing Delta Profile, Delta POC, positive and negative
  delta histograms, delta divergence, delta distribution, and historical delta
  comparison.
- **Volume Breakdown** - Normal volume, buy/sell volume split, volume delta,
  volume delta candles, Cumulative Volume Delta (CVD), volume moving averages,
  relative volume (RVOL), volume spikes, session volume, and aggressive
  buying/selling visualization.

### Footprint Charts

- **Display Modes** - `Bid x Ask`, `Delta`, `Volume`, and `Imbalance` cluster
  layouts.
- **Metrics per Level and Bar** - Bid volume, ask volume, price-level volume,
  price-level delta, total bar volume, bar delta, and cumulative delta.
- **Microstructure Detection** - Diagonal imbalances, stacked imbalances,
  buy/sell imbalances with configurable thresholds, absorption detection,
  exhaustion detection, unfinished auctions, large volume clusters, and
  unusually large trade highlights.

### Advanced Order Flow Visualization

- **Volume Bubbles** - Buy, sell, delta, and large-trade bubbles scaled by
  executed volume and colored by aggressive pressure, with configurable minimum
  volume thresholds and historical playback.
- **Bookmap-Style Liquidity Heatmap** - Continuous 2D color-intensity map of
  resting limit orders over time, displaying liquidity concentration, large
  liquidity walls, additions and cancellations, pulling and stacking, liquidity
  imbalance, and potential liquidity zones.
- **Depth of Market (DOM)** - Real-time and historical order-book ladder
  displaying bid/ask sizes, market depth, order-book imbalance, large resting
  orders, liquidity walls, spread, last traded price, and depth changes.
- **Microstructure Signals** - CVD, delta divergence, volume and bid/ask
  imbalance, absorption, aggressive execution, large trade detection, iceberg
  order indicators (activated strictly when order-book refill evidence exists),
  whale activity filters, stop-run detection, liquidity sweeps, failed
  breakouts, and stacked buying/selling pressure. Estimated activity is never
  presented as confirmed hidden or whale orders.

## Technical Indicators

Multiple concurrent indicators are supported with independent parameter sets
and custom indicator extensibility.

- **Volume-Weighted Series** - VWAP, Anchored VWAP, Session VWAP, and VWAP
  standard-deviation bands.
- **Momentum and Trend** - Relative Strength Index (RSI), Moving Average
  Convergence Divergence (MACD), Exponential Moving Average (EMA), Simple
  Moving Average (SMA), Bollinger Bands, and Average True Range (ATR).
- **Derivatives and Order Flow Overlays** - Volume Profile, Delta Profile, CVD,
  Open Interest, Funding Rate, Liquidations, Order Book Imbalance, Relative
  Volume, and Volume Delta.
- **Price Action Structure** - Market Structure breaks, Swing Highs and Lows,
  automated Support and Resistance zones, and Fair Value Gaps (FVG,
  three-candle price imbalances where outer wicks do not overlap).

## Realistic Paper Trading and Execution Simulation

The simulated execution engine models live exchange matching mechanics rather
than naive price-touch fills.

- **Order Types** - Market, Limit, Stop, Stop-Loss, Take-Profit, multi-level
  Take-Profit ladders, and Trailing Stops.
- **Position Controls** - Configurable starting balance, position sizing, long
  and short positions, leverage simulation, partial position closing, and live
  order modification or cancellation.
- **Execution Realism** - Exchange-specific maker and taker fee schedules,
  configurable execution latency, bid-ask spread consumption, depth-weighted
  slippage, market impact estimation, partial order fills, limit-order
  queue-position estimation (when L2 data permits), order rejection checks,
  minimum order size and tick-size precision enforcement, perpetual funding
  payments, and realistic maintenance-margin liquidation calculations.

## Blind Historical Market Replay

The historical market replay engine enables trading practice on real historical
datasets without look-ahead bias.

- **Random Day Generator** - Selects a random historical trading day across a
  user-specified exchange, trading pair, date range, and timeframe while
  concealing future dates and post-entry price action.
- **Playback Controls** - Play, Pause, Resume, step forward one candle, step
  backward one candle (where state snapshots permit), preset speeds (`0.25x`,
  `0.5x`, `1x`, `2x`, `5x`, `10x`, `20x`), and custom replay multipliers.
- **Synchronized Visual Updates** - Candlesticks, footprint clusters, Volume
  Profile, Delta Profile, volume, delta, order-book DOM, and liquidity heatmaps
  update in lockstep with the replay clock.

## Historical Data Download Manager

Local market datasets are managed through a dedicated download controller for
offline charting and replay.

- **Granular Selection** - Filter by exchange, trading pair, date range, and
  data type (OHLCV candles, trade-by-trade records, tick data, L2 order-book
  snapshots, funding rates, and open interest).
- **Transfer Management** - Live progress bars, storage-footprint estimation,
  pause/resume/cancel controls, automatic recovery of interrupted transfers,
  duplicate record filtering, and missing-data gap detection.
- **Storage Hygiene** - Local datasets are partitioned by exchange, symbol, and
  date in Parquet format, with selective cache deletion and clear availability
  matrices per venue.

## Trading Calendar, Journal, and Analytics

### Training Calendar

- Daily calendar heatmap tracking both live paper-trading and historical replay
  sessions.
- Per-day metrics including trade count, winning trades, losing trades, win
  rate, net PnL, profit factor, average win, average loss, average R-multiple
  (profit or loss expressed as a multiple of initial risk), maximum drawdown,
  best/worst trading day, trading frequency, and strategy breakdown.
- Click-through session inspection and filtering by exchange, pair, strategy,
  date range, and session mode (replay vs regular paper trading).

### Automated Trade Journal and Analytics Dashboard

- Automatic capture of entry/exit prices, entry/exit timestamps, position size,
  direction, stop-loss, take-profit, fees, slippage, gross/net PnL, R-multiple,
  strategy tag, exchange, symbol, and replay date.
- Rich annotations supporting trade screenshots, mistake tags, and personal
  notes.
- Portfolio analytics featuring equity curves, drawdown charts, win rate,
  profit factor, average R, expectancy, risk/reward distributions, consecutive
  win/loss streaks, and performance segmented by session, weekday, timeframe,
  trading pair, and strategy.

### Data Export and Import

- Full export and import of individual sessions, complete trade history,
  journal entries, calendar performance, strategy statistics, replay results,
  and trade-by-trade records.
- Supported formats include `CSV`, `JSON`, Excel-compatible `.xlsx`, and
  formatted `PDF` trading reports.

## Workspace Layout and Keyboard Shortcuts

### Terminal Workspace

- **Main Area** - Large customizable chart grid, exchange and market selector,
  timeframe bar, indicator toolbar, and drawing toolset.
- **Side Panels** - Order book / DOM ladder, watchlist, market information,
  order entry ticket, and position management.
- **Bottom Panels** - Volume Profile, Delta Profile, footprint tools, trading
  history, open orders, active positions, and trading journal.
- **Additional Windows** - Standalone liquidity heatmap, market replay
  controller, trading calendar, and performance analytics dashboard.

### Customizable Hotkeys

User-configurable keyboard bindings with optional order-confirmation guards
cover market buy/sell, position close, cancel all open orders, pair and
timeframe switching, chart zoom, layout switching, replay start/pause,
single-candle stepping, workspace switching, and panel toggling.

## Docker Runtime and Setup

The project uses Docker and Docker Compose to standardize the runtime
environment, local data volumes, automated testing suite, and Windows
executable packaging pipeline.

### Environment Configuration

Repository branch defaults for the `ehub` bootstrap and build orchestration are
stored in `.env`.

```ini
# ehub configuration
DEF_BR="main"

# ehub bootstrap configuration
SRC_BR="main"
```

Additional runtime environment variables can be supplied in `.env` or passed to
Docker Compose.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DEF_BR` | `main` | Default target branch for `ehub` sync. |
| `SRC_BR` | `main` | Source bootstrap branch for `ehub` builds. |
| `DATA_DIR` | `/data/market` | Volume path for DuckDB and Parquet datasets. |
| `USER_STATE_DIR` | `/data/user` | Volume path for SQLite journals and state. |
| `RUST_LOG` | `info` | Logging level for Rust data and replay engines. |

### Containerized Architecture Services

A standard `docker-compose.yml` topology defines three cooperating services.

1. `trading-core` - Runs the Rust market data ingestion engine, DuckDB/SQLite
   storage manager, paper-trading matching engine, and WebSocket/IPC bridge.
2. `trading-ui` - Serves or bundles the Tauri/TypeScript/WebGL2 terminal
   frontend and connects to `trading-core`.
3. `trading-builder` - Cross-compiles and packages the standalone Windows
   `.exe` installer and portable `.exe` artifact into `./dist` without
   requiring a local Rust or Node toolchain on the host machine.

### Quick Start with Docker Compose

Run the following commands from the repository root to build and start the
containerized platform.

```bash
# 1. Verify environment configuration
cat .env

# 2. Build and launch the core engine and terminal services
docker compose up --build -d

# 3. Stream runtime logs from the data and replay engine
docker compose logs -f trading-core
```

### Building Windows Deliverables via Docker

To generate the zero-dependency Windows `.exe` installer and portable `.exe`
binary for one-click desktop launch, run the containerized builder profile.

```bash
# Produce trading_ohye-setup.exe and trading_ohye-portable.exe in ./dist
docker compose --profile package run --rm trading-builder
```

The packaging container outputs the following deliverables into the host
`./dist` directory.

- `trading_ohye-setup.exe` - Windows installer that configures the desktop
  shortcut, Start Menu entry, application icon, auto-updater hook, and isolated
  `%APPDATA%\trading_ohye` user data directory (preserving trading history and
  downloaded datasets during uninstallation or updates).
- `trading_ohye-portable.exe` - Self-contained portable Windows executable that
  runs without installation and stores data in a local `./user_data` folder
  alongside the binary.

### Running Automated Tests in Docker

Execute the regression and calculation verification suite inside the container
prior to packaging.

```bash
docker compose --profile test run --rm trading-core cargo test --workspace
```

## Development Roadmap

Development proceeds across six sequential phases, where every phase must pass
automated verification before advancing.

- **Phase 1 - Core Foundation** - Desktop application shell, Windows installer
  pipeline, exchange connectors, DuckDB/Parquet historical storage, smooth
  candlestick rendering, multi-timeframe aggregation, market selector, and
  baseline paper trading.
- **Phase 2 - Advanced Charting** - Volume Profile, Delta Profile, bid-ask
  Footprint charts, CVD, DOM ladder, volume bubbles, and WebGL2 Bookmap-style
  liquidity heatmap.
- **Phase 3 - Historical Replay** - Random day generator, blind historical
  market replay engine, speed and step controls, replay-synchronized paper
  trading, and historical order-flow playback.
- **Phase 4 - Trading Research** - Full technical indicator library, market
  scanners, real-time alerts, custom strategy builder, historical backtesting
  engine, and risk management controls.
- **Phase 5 - Analytics and Portability** - Training calendar heatmap,
  automated trade journal, performance analytics dashboard, trade playback, and
  CSV/JSON/Excel/PDF import and export.
- **Phase 6 - Finalization** - Profiling and memory optimization, data
  integrity validation, automated local backups, auto-updater integration, and
  clean-room Windows `.exe` installation testing.

## Automated Testing and Quality Control

An integrated testing dashboard tracks verification status across all
analytical and execution subsystems.

- **Market Data and Charting Audits** - Candlestick aggregation, custom
  timeframe conversion, missing-record detection, and duplicate filtering.
- **Order-Flow Math Verification** - Volume Profile binning, Delta Profile
  summation, Footprint bid/ask classification, Cumulative Delta, and exact POC,
  VAH, and VAL calculation against reference datasets.
- **Execution and PnL Accuracy** - Market/limit/stop order matching, partial
  fills, maker/taker fees, depth-based slippage, position sizing, realized and
  unrealized PnL, and leveraged liquidation thresholds.
- **Replay Integrity** - Multi-chart clock synchronization, deterministic
  random date selection, and strict zero-look-ahead enforcement.
- **Feature Readiness Tracking** - The internal QA dashboard categorizes every
  module into Passed Tests, Failed Tests, Partially Implemented Features,
  Features Requiring Unavailable Data, and Known Bugs.

## License

This project is distributed under the MIT License. See [LICENSE](LICENSE) for
full terms. Copyright (c) 2026 okggff.
