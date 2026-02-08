# Price-Forecasting-HTML5

A **pure HTML5 + Vanilla JavaScript** price-forecasting demo that runs entirely in the browser.

This project fetches historical market data from **CoinGecko** and applies **three lightweight time-series forecasting methods** side-by-side — with **no frameworks, no charting libraries, and no ML dependencies**.

Everything runs **client-side** using ES modules, plain math, and the HTML5 canvas.

---

## ✨ What This Demo Is

- A **browser-native time-series modeling sandbox**
- A reference for **statistical forecasting without libraries**
- A clean example of **robust data handling** for noisy crypto markets
- A baseline comparison tool (not a trading system)

---

## 🚀 Features

- Fetches real price data from CoinGecko
- Fully client-side (no backend)
- Adjustable:
  - History window (`days`)
  - Forecast horizon
  - Seasonal period
  - AR order `p`
- Robust preprocessing:
  - Pair-safe filtering (no timestamp/price mismatch)
  - Fixed-interval resampling (hourly by default)
  - Visualization-only downsampling
- Interactive **canvas-based chart** showing:
  - Actual resampled price history
  - Forecast extensions for each model
- Skeuomorphic **Bootstrap 5 UI** (hardware-console style)

---

## 📁 Project Structure

```
Price-Forecasting-HTML5/
│
├── index.html                 # Bootstrap 5 UI + canvas
├── app.js                     # Data pipeline, resampling, forecasting, plotting
├── naiveForecast.js           # Naive & seasonal-naive (level + returns)
├── holtWintersForecast.js     # Holt-Winters (additive & multiplicative)
├── arOlsForecast.js           # AR(p) via OLS with ridge regularization
└── README.md
```

---

## 📊 Forecasting Methods

### 1. Naive / Seasonal-Naive (Returns Mode)
- Baseline model
- Operates on **log-returns** by default
- Seasonal-naive repeats the most recent full season
- Includes optional per-step clamping to prevent runaway forecasts
- Surprisingly hard to beat in high-noise markets

---

### 2. Holt-Winters (Multiplicative)
- Triple exponential smoothing:
  - Level
  - Trend
  - Seasonality
- Implemented as **additive smoothing in log-space**
- Better behaved for assets whose volatility scales with price
- Requires at least `2 × period` points (optionally stricter)

---

### 3. Autoregressive AR(p) via OLS
- Linear autoregressive model:
  ```
  yₜ = c + φ₁yₜ₋₁ + … + φₚyₜ₋ₚ
  ```
- Default mode: **AR on log-returns**
- Coefficients solved with **Ordinary Least Squares**
- Includes:
  - Ridge regularization (prevents singular matrices)
  - Optional per-step jump clamping
- Lightweight alternative to ARIMA-style models

---

## 🧠 Data Handling (Important)

This demo **does not** naïvely trust raw API output.

Robustness upgrades include:

- **Pair-safe filtering**  
  Prices and timestamps are filtered together (no silent misalignment).

- **Fixed-interval resampling**  
  CoinGecko changes granularity depending on range.  
  Data is resampled to a fixed interval (default: **1 hour**) so that:
  - `period = 24` ≈ daily seasonality
  - `period = 168` ≈ weekly seasonality

- **Visualization-only downsampling**  
  Models always run on the full resampled series.

---

## 🧠 Data Source

Price data is fetched from the CoinGecko API:

```
/coins/{id}/market_chart
```

- Coin ID: `funtoken`
- Currency: USD
- No API key required
- Rate limits apply (automatic retry + short-term caching included)

---

## ▶️ Running Locally

Because this project uses **ES modules**, it must be served over HTTP.

### Option 1: Python (recommended)

```bash
python3 -m http.server 5173
```

Then open:

```
http://localhost:5173
```

### Option 2: Any static server

- `npx serve`
- `bun serve`
- `live-server`
- VS Code Live Server extension

❌ Opening `index.html` via `file://` will **not** work.

---

## ⚙️ Configuration Notes

- **All horizons and periods are measured in resampled points**
  - With the default 1-hour interval:
    - `period = 24` → daily
    - `period = 168` → weekly
- Larger `days` values increase computation cost
- Recommended:
  ```
  p << number of data points
  ```
- AR, HW, and Naive are intentionally constrained to avoid misleading explosions

---

## ⚠️ Disclaimer

This project is **educational and experimental**.

It is **not financial advice** and should **not** be used for live trading or investment decisions.

Crypto markets are:
- Non-stationary
- Regime-driven
- Heavy-tailed
- Adversarial

This demo exists to show **how far you can go with disciplined statistics in the browser** — not to predict markets.

---

## 🧩 Ideas for Extensions

- Walk-forward / rolling backtests
- MAE / RMSE model comparison
- Ensemble forecasts
- Confidence bands
- Residual diagnostics
- WebWorker offloading
- WebGPU / WASM acceleration
- Additional models:
  - EMA crossover
  - Kalman filter
  - State-space models
  - LSTM (WebGPU)

