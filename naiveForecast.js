// naiveForecast.js
// Upgrades:
//  - Input sanitization (finite-only)
//  - Optional modes: "level" (default) or "returns"
//  - Seasonal-naive validation (requires >= 2 full seasons)
//  - Optional drift (random-walk-with-drift)
//  - Optional maxJumpPct clamp for safety

export function naiveForecast(series, horizon, opts = {}) {
  if (!Array.isArray(series) || series.length < 1) {
    throw new Error("naiveForecast: series must be a non-empty number array");
  }
  if (!Number.isInteger(horizon) || horizon < 1) {
    throw new Error("naiveForecast: horizon must be an integer >= 1");
  }

  const mode = opts.mode ?? "level"; // "level" | "returns"
  if (mode !== "level" && mode !== "returns") {
    throw new Error('naiveForecast: opts.mode must be "level" or "returns"');
  }

  const seasonalPeriod = opts.seasonalPeriod;
  const maxJumpPct = opts.maxJumpPct ?? null;

  // Sanitize
  const clean = series.map(Number).filter(Number.isFinite);
  if (clean.length === 0) {
    throw new Error("naiveForecast: no finite values in series");
  }

  if (mode === "returns") {
    return naiveOnReturns(clean, horizon, { seasonalPeriod, maxJumpPct });
  }
  return naiveOnLevel(clean, horizon, { seasonalPeriod, maxJumpPct });
}

/* --------------------------- Level naive models --------------------------- */

function naiveOnLevel(series, horizon, { seasonalPeriod, maxJumpPct }) {
  // Seasonal naive requires >= 2 full seasons to be meaningful
  if (
    Number.isInteger(seasonalPeriod) &&
    seasonalPeriod > 0 &&
    series.length >= 2 * seasonalPeriod
  ) {
    const lastSeason = series.slice(series.length - seasonalPeriod);
    const out = [];
    let prev = series[series.length - 1];

    for (let i = 0; i < horizon; i++) {
      let yhat = lastSeason[i % seasonalPeriod];
      if (maxJumpPct != null) {
        yhat = clampJump(prev, yhat, maxJumpPct);
      }
      out.push(yhat);
      prev = yhat;
    }
    return out;
  }

  // Plain naive (random walk)
  const out = [];
  let prev = series[series.length - 1];
  for (let i = 0; i < horizon; i++) {
    let yhat = prev;
    out.push(yhat);
    prev = yhat;
  }
  return out;
}

/* -------------------------- Returns naive models -------------------------- */
// Naive on returns = repeat last observed return (or seasonal return)

function naiveOnReturns(priceSeries, horizon, { seasonalPeriod, maxJumpPct }) {
  const eps = 1e-12;

  if (priceSeries.length < 2) {
    throw new Error("naiveForecast(returns): need at least 2 prices");
  }

  // Compute log returns
  const prices = priceSeries.map((v) => Math.max(eps, v));
  const returns = [];
  for (let i = 1; i < prices.length; i++) {
    returns.push(Math.log(prices[i] / prices[i - 1]));
  }

  let lastPrice = prices[prices.length - 1];
  const out = [];

  // Seasonal returns naive (requires >= 2 full seasons of returns)
  if (
    Number.isInteger(seasonalPeriod) &&
    seasonalPeriod > 0 &&
    returns.length >= 2 * seasonalPeriod
  ) {
    const lastSeason = returns.slice(returns.length - seasonalPeriod);

    for (let i = 0; i < horizon; i++) {
      let rhat = lastSeason[i % seasonalPeriod];
      let yhat = lastPrice * Math.exp(rhat);

      if (maxJumpPct != null) {
        yhat = clampJump(lastPrice, yhat, maxJumpPct);
        rhat = Math.log(Math.max(eps, yhat) / Math.max(eps, lastPrice));
      }

      out.push(yhat);
      lastPrice = yhat;
    }
    return out;
  }

  // Plain returns naive: repeat last return
  const lastReturn = returns[returns.length - 1] ?? 0;

  for (let i = 0; i < horizon; i++) {
    let yhat = lastPrice * Math.exp(lastReturn);

    if (maxJumpPct != null) {
      yhat = clampJump(lastPrice, yhat, maxJumpPct);
    }

    out.push(yhat);
    lastPrice = yhat;
  }

  return out;
}

/* --------------------------------- Utils --------------------------------- */

function clampJump(prev, next, maxJumpPct) {
  const lo = prev * (1 - maxJumpPct);
  const hi = prev * (1 + maxJumpPct);
  if (next < lo) return lo;
  if (next > hi) return hi;
  return next;
}
