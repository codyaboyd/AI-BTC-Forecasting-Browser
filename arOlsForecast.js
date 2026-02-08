// arOlsForecast.js
// Robust upgrades:
//  - Optional ridge regularization (lambda) to avoid singular XtX
//  - Optional log-returns mode (recommended for BTC): model returns, reconstruct price
//  - Optional per-step clamp (maxJumpPct) to prevent runaway forecasts
//  - Safer handling of non-finite inputs

export function arOlsForecast(series, horizon, opts = {}) {
  if (!Array.isArray(series) || series.length < 5) {
    throw new Error("arOlsForecast: series must have length >= 5");
  }
  if (!Number.isInteger(horizon) || horizon < 1) {
    throw new Error("arOlsForecast: horizon must be an integer >= 1");
  }

  const p = opts.p ?? 5;
  if (!Number.isInteger(p) || p < 1) {
    throw new Error("arOlsForecast: p must be an integer >= 1");
  }

  const mode = opts.mode ?? "returns"; // "returns" | "level"
  if (mode !== "returns" && mode !== "level") {
    throw new Error('arOlsForecast: opts.mode must be "returns" or "level"');
  }

  const lambda = opts.lambda ?? 1e-6; // ridge strength
  if (typeof lambda !== "number" || !Number.isFinite(lambda) || lambda < 0) {
    throw new Error("arOlsForecast: opts.lambda must be a finite number >= 0");
  }

  const maxJumpPct = opts.maxJumpPct ?? null; // e.g., 0.25 caps +/-25% per step
  if (
    maxJumpPct != null &&
    (typeof maxJumpPct !== "number" || !Number.isFinite(maxJumpPct) || maxJumpPct <= 0)
  ) {
    throw new Error("arOlsForecast: opts.maxJumpPct must be a finite number > 0 or null");
  }

  // Clean series: keep only finite numbers (caller should already do this, but be safe)
  const clean = series.map(Number).filter(Number.isFinite);
  if (clean.length !== series.length) {
    // If you prefer hard fail, swap to throw.
    // throw new Error("arOlsForecast: series contains non-finite values");
  }
  if (clean.length <= p + 1) {
    throw new Error(`arOlsForecast: series too short for p=${p}`);
  }

  if (mode === "returns") {
    return arOnLogReturns(clean, horizon, { p, lambda, maxJumpPct });
  }
  return arOnLevel(clean, horizon, { p, lambda, maxJumpPct });
}

/* ------------------------------ AR on level ------------------------------ */

function arOnLevel(series, horizon, { p, lambda, maxJumpPct }) {
  const { beta } = fitArOls(series, p, lambda);

  const history = series.slice();
  const out = [];

  for (let h = 0; h < horizon; h++) {
    let yhat = beta[0];
    for (let j = 1; j <= p; j++) yhat += beta[j] * history[history.length - j];

    if (maxJumpPct != null) {
      const prev = history[history.length - 1];
      yhat = clampJump(prev, yhat, maxJumpPct);
    }

    out.push(yhat);
    history.push(yhat);
  }

  return out;
}

/* ---------------------------- AR on log returns --------------------------- */
// r_t = ln(P_t / P_{t-1})
// Fit AR(p) on r_t, forecast r, then reconstruct price forward.

function arOnLogReturns(priceSeries, horizon, { p, lambda, maxJumpPct }) {
  const eps = 1e-12;

  // Require positive prices for log returns
  const prices = priceSeries.map((v) => Math.max(eps, v));
  if (prices.length <= p + 2) {
    throw new Error(`arOlsForecast(returns): series too short for p=${p}`);
  }

  const returns = [];
  for (let i = 1; i < prices.length; i++) {
    returns.push(Math.log(prices[i] / prices[i - 1]));
  }

  // Fit AR on returns
  const { beta } = fitArOls(returns, p, lambda);

  const rHist = returns.slice();
  let lastPrice = prices[prices.length - 1];
  const out = [];

  for (let h = 0; h < horizon; h++) {
    let rhat = beta[0];
    for (let j = 1; j <= p; j++) rhat += beta[j] * rHist[rHist.length - j];

    // Convert return to price
    let yhat = lastPrice * Math.exp(rhat);

    if (maxJumpPct != null) {
      yhat = clampJump(lastPrice, yhat, maxJumpPct);
      // If we clamp price, update implied return to keep rHist consistent
      rhat = Math.log(Math.max(eps, yhat) / Math.max(eps, lastPrice));
    }

    out.push(yhat);
    rHist.push(rhat);
    lastPrice = yhat;
  }

  return out;
}

/* ------------------------------- OLS fitter ------------------------------ */

function fitArOls(series, p, lambda) {
  if (series.length <= p + 1) {
    throw new Error(`fitArOls: series too short for p=${p}`);
  }

  const N = series.length;
  const rows = N - p;

  // X: rows x (p+1) ; Y: rows
  const X = new Array(rows);
  const Y = new Array(rows);

  for (let r = 0; r < rows; r++) {
    const t = p + r;
    const row = new Array(p + 1);
    row[0] = 1; // intercept
    for (let j = 1; j <= p; j++) row[j] = series[t - j];
    X[r] = row;
    Y[r] = series[t];
  }

  const Xt = transpose(X);
  const XtX = matMul(Xt, X);
  const XtY = matVecMul(Xt, Y);

  // Ridge: XtX + lambda * I (excluding intercept)
  if (lambda > 0) {
    for (let i = 1; i < XtX.length; i++) XtX[i][i] += lambda;
  }

  const XtXInv = invertMatrix(XtX);
  const beta = matVecMul(XtXInv, XtY);

  return { beta };
}

function clampJump(prev, next, maxJumpPct) {
  const lo = prev * (1 - maxJumpPct);
  const hi = prev * (1 + maxJumpPct);
  if (next < lo) return lo;
  if (next > hi) return hi;
  return next;
}

/* ------------------------------- LinAlg ---------------------------------- */

function transpose(A) {
  const r = A.length;
  const c = A[0].length;
  const T = Array.from({ length: c }, () => new Array(r));
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) T[j][i] = A[i][j];
  return T;
}

function matMul(A, B) {
  const r = A.length;
  const k = A[0].length;
  const c = B[0].length;
  const out = Array.from({ length: r }, () => new Array(c).fill(0));
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      let s = 0;
      for (let t = 0; t < k; t++) s += A[i][t] * B[t][j];
      out[i][j] = s;
    }
  }
  return out;
}

function matVecMul(A, v) {
  const r = A.length;
  const c = A[0].length;
  const out = new Array(r).fill(0);
  for (let i = 0; i < r; i++) {
    let s = 0;
    for (let j = 0; j < c; j++) s += A[i][j] * v[j];
    out[i] = s;
  }
  return out;
}

// Gauss-Jordan with partial pivoting.
// With ridge enabled, this should rarely fail; if it does, increase lambda.
function invertMatrix(M) {
  const n = M.length;
  const A = M.map((row) => row.slice());
  const I = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))
  );

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let best = Math.abs(A[col][col]);

    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r][col]);
      if (v > best) {
        best = v;
        pivotRow = r;
      }
    }

    if (best < 1e-12) throw new Error("invertMatrix: matrix is singular (try larger lambda)");

    if (pivotRow !== col) {
      [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
      [I[col], I[pivotRow]] = [I[pivotRow], I[col]];
    }

    const pivot = A[col][col];
    for (let j = 0; j < n; j++) {
      A[col][j] /= pivot;
      I[col][j] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = A[r][col];
      for (let j = 0; j < n; j++) {
        A[r][j] -= f * A[col][j];
        I[r][j] -= f * I[col][j];
      }
    }
  }

  return I;
}
