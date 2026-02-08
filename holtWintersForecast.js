// holtWintersForecast.js
// Upgrades:
//  - Input sanitization (finite-only, reject too-short)
//  - Optional "alreadyLog" flag (so caller can pass log(series) safely)
//  - Optional multiplicative mode implemented via log-space additive (if caller passes level series)
//  - Seasonality sanity check: warns/guards against "period too large for data"
//  - Defensive init + clamped params

export function holtWintersAdditiveForecast(series, horizon, opts = {}) {
  if (!Array.isArray(series) || series.length < 2) {
    throw new Error("holtWintersAdditiveForecast: series must have length >= 2");
  }
  if (!Number.isInteger(horizon) || horizon < 1) {
    throw new Error("holtWintersAdditiveForecast: horizon must be an integer >= 1");
  }
  if (!Number.isInteger(opts.period) || opts.period < 2) {
    throw new Error("holtWintersAdditiveForecast: opts.period must be an integer >= 2");
  }

  const mode = opts.mode ?? "additive"; // "additive" | "multiplicative"
  if (mode !== "additive" && mode !== "multiplicative") {
    throw new Error('holtWintersAdditiveForecast: opts.mode must be "additive" or "multiplicative"');
  }

  // If you call this with log(series) yourself, set alreadyLog=true to avoid double logging.
  const alreadyLog = Boolean(opts.alreadyLog);

  // Clean/sanitize
  const clean = series.map(Number).filter(Number.isFinite);
  if (clean.length !== series.length) {
    // If you prefer hard fail, swap to throw:
    // throw new Error("holtWintersAdditiveForecast: series contains non-finite values");
  }

  const m = opts.period;

  // Require enough data
  if (clean.length < 2 * m) {
    throw new Error(
      `holtWintersAdditiveForecast: need at least 2*period points (got ${clean.length}, period=${m})`
    );
  }

  // Optional guard: if you have *barely* 2 seasons, HW is very shaky.
  // Recommend at least 3 seasons if possible.
  const seasons = Math.floor(clean.length / m);
  if ((opts.requireSeasons ?? 2) > seasons) {
    throw new Error(
      `holtWintersAdditiveForecast: need at least ${opts.requireSeasons} full seasons ` +
        `(got ${seasons}, period=${m}, points=${clean.length})`
    );
  }

  const alpha = clamp01(opts.alpha ?? 0.3);
  const beta = clamp01(opts.beta ?? 0.1);
  const gamma = clamp01(opts.gamma ?? 0.1);

  // Multiplicative seasonality via log transform (robust for assets like BTC)
  if (mode === "multiplicative") {
    const eps = 1e-12;
    const logSeries = alreadyLog
      ? clean.slice()
      : clean.map((v) => Math.log(Math.max(eps, v)));

    const logForecast = holtWintersAdditiveCore(logSeries, horizon, m, alpha, beta, gamma);
    return logForecast.map((v) => Math.exp(v));
  }

  // Pure additive mode
  return holtWintersAdditiveCore(clean, horizon, m, alpha, beta, gamma);
}

/* ---------------------------- Core implementation ---------------------------- */

function holtWintersAdditiveCore(series, horizon, m, alpha, beta, gamma) {
  // Initialization using first two seasons
  const season1 = series.slice(0, m);
  const season2 = series.slice(m, 2 * m);
  const avg1 = mean(season1);
  const avg2 = mean(season2);

  let level = avg1;

  // Trend per step
  let trend = (avg2 - avg1) / m;

  // Seasonal components (centered)
  let seasonals = season1.map((v) => v - avg1);

  for (let t = 0; t < series.length; t++) {
    const y = series[t];
    const idx = t % m;
    const s = seasonals[idx];

    const prevLevel = level;
    const prevTrend = trend;

    // Additive HW update
    level = alpha * (y - s) + (1 - alpha) * (prevLevel + prevTrend);
    trend = beta * (level - prevLevel) + (1 - beta) * prevTrend;
    seasonals[idx] = gamma * (y - level) + (1 - gamma) * s;
  }

  // Forecast
  const out = [];
  for (let h = 1; h <= horizon; h++) {
    const s = seasonals[(series.length + h - 1) % m];
    out.push(level + h * trend + s);
  }
  return out;
}

/* --------------------------------- Helpers --------------------------------- */

function mean(arr) {
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

function clamp01(x) {
  if (typeof x !== "number" || !Number.isFinite(x)) return 0.5;
  return Math.max(0, Math.min(1, x));
}
