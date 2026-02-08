// app.js (drop-in replacement)
import { naiveForecast } from "./naiveForecast.js";
import { holtWintersAdditiveForecast } from "./holtWintersForecast.js";
import { arOlsForecast } from "./arOlsForecast.js";

const COINGECKO_COIN_ID = "bitcoin";
const VS = "usd";

// Everything (period, horizon) becomes "steps" of this interval.
const RESAMPLE_STEP_MS = 60 * 60 * 1000; // 1 hour

// UI
const $days = document.getElementById("days");
const $horizon = document.getElementById("horizon");
const $period = document.getElementById("period");
const $p = document.getElementById("p");
const $run = document.getElementById("run");
const canvas = document.getElementById("chart");
const ctx = canvas.getContext("2d");

// Simple in-memory cache to reduce 429s while tweaking params
const _cache = new Map();

$run.addEventListener("click", () => run().catch((err) => alert(err.message)));
run().catch((err) => alert(err.message));

async function run() {
  clearCanvas();

  const days = String($days.value || "").trim();
  const horizon = intInRange($horizon.value, "horizon", 1, 500);
  const period = intInRange($period.value, "period", 2, 5000);
  const p = intInRange($p.value, "p", 1, 50);

  const url = new URL(
    `https://api.coingecko.com/api/v3/coins/${COINGECKO_COIN_ID}/market_chart`
  );
  url.searchParams.set("vs_currency", VS);
  url.searchParams.set("days", days);

  const json = await fetchJsonWithRetryCached(url.toString(), { tries: 4 });
  if (!json?.prices?.length) throw new Error("No price data returned from CoinGecko.");

  // 1) Filter pairs together (fixes x/y mismatch bugs)
  const pairsRaw = json.prices
    .map(([t, v]) => [Number(t), Number(v)])
    .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v))
    .sort((a, b) => a[0] - b[0]);

  if (pairsRaw.length < 3) throw new Error("Not enough valid price points.");

  // 2) Resample to a fixed interval (robust period/horizon meaning)
  const pairs = resampleLast(pairsRaw, RESAMPLE_STEP_MS);
  if (pairs.length < 10) {
    throw new Error(
      `Too few points after resampling (${pairs.length}). Try a larger 'days' value.`
    );
  }

  const xModel = pairs.map(([t]) => t);
  const yModel = pairs.map(([, v]) => v);

  // 3) Visualization downsample ONLY (do not feed downsampled data to models)
  const { x: xPlot, y: yPlot } = downsample(xModel, yModel, 800);

  // 4) Guard model requirements against the full model series
  if (yModel.length < Math.max(10, 2 * period + 2)) {
    throw new Error(
      `Not enough points (${yModel.length}) for period=${period} at ${RESAMPLE_STEP_MS / 3600000}h steps. ` +
        `Either increase days or reduce period.`
    );
  }

  // 5) Forecasts
  // Naive baseline (returns mode is a better crypto baseline; clamp avoids wild spikes)
  const yNaive = naiveForecast(yModel, horizon, {
    seasonalPeriod: period,
    mode: "returns",
    maxJumpPct: 0.25,
  });

  // Holt-Winters: multiplicative seasonality via log-space inside the module
  const yHW = holtWintersAdditiveForecast(yModel, horizon, {
    period,
    mode: "multiplicative",
    requireSeasons: 2, // set to 3 for stricter stability
  });

  // AR on log-returns (default in updated module, but explicit is clearer)
  const yAR = arOlsForecast(yModel, horizon, {
    p,
    mode: "returns",
    lambda: 1e-6,
    maxJumpPct: 0.25,
  });

  // 6) Build combined X axis for plotting (use fixed interval)
  const xLast = xPlot[xPlot.length - 1];
  const xForecast = Array.from(
    { length: horizon },
    (_, i) => xLast + (i + 1) * RESAMPLE_STEP_MS
  );
  const xAll = xPlot.concat(xForecast);

  // Plot actual series (downsampled) + forecasts aligned to chart
  const actualAll = yPlot.concat(Array.from({ length: horizon }, () => null));

  // Forecasts are computed on full yModel, but plotted as horizon-only tails after yPlot.
  const naiveAll = Array.from({ length: yPlot.length }, () => null).concat(yNaive);
  const hwAll = Array.from({ length: yPlot.length }, () => null).concat(yHW);
  const arAll = Array.from({ length: yPlot.length }, () => null).concat(yAR);

  drawMultiLineChart(ctx, canvas, xAll, [
    { name: "Actual (resampled)", values: actualAll },
    { name: `Naive (returns, seasonal=${period})`, values: naiveAll },
    { name: "Holt-Winters (multiplicative)", values: hwAll },
    { name: `AR(${p}) (returns)`, values: arAll },
  ]);
}

/* ----------------------------- Data helpers ----------------------------- */

function intInRange(v, name, min, max) {
  const n = Number.parseInt(String(v), 10);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be an integer in [${min}, ${max}]`);
  }
  return n;
}

// Resample to fixed buckets, taking the last observed value in each bucket.
// pairs must be sorted by timestamp.
function resampleLast(pairs, stepMs) {
  const out = [];
  let i = 0;

  const t0 = pairs[0][0];
  let bucketStart = Math.floor(t0 / stepMs) * stepMs;
  let bucketEnd = bucketStart + stepMs;

  let last = null;

  while (i < pairs.length) {
    const [t, v] = pairs[i];

    // advance buckets until t fits
    while (t >= bucketEnd) {
      if (last != null) out.push([bucketStart, last]);
      bucketStart = bucketEnd;
      bucketEnd += stepMs;
      last = null;
    }

    last = v;
    i++;
  }

  if (last != null) out.push([bucketStart, last]);
  return out;
}

/* ----------------------------- Fetch helpers ---------------------------- */

async function fetchJsonWithRetryCached(url, { tries = 4 } = {}) {
  const cached = _cache.get(url);
  if (cached && Date.now() - cached.t < 30_000) return cached.json; // 30s cache

  let lastErr;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (res.status === 429) throw new Error("CoinGecko rate limited (429).");
      if (!res.ok) throw new Error(`CoinGecko error ${res.status}: ${await safeText(res)}`);

      const json = await res.json();
      _cache.set(url, { t: Date.now(), json });
      return json;
    } catch (e) {
      lastErr = e;
      const waitMs = 300 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

async function safeText(res) {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

/* ------------------------------ Chart utils ----------------------------- */

function clearCanvas() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function downsample(x, y, maxPoints) {
  if (x.length <= maxPoints) return { x, y };
  const stride = Math.ceil(x.length / maxPoints);
  const xx = [];
  const yy = [];
  for (let i = 0; i < x.length; i += stride) {
    xx.push(x[i]);
    yy.push(y[i]);
  }
  return { x: xx, y: yy };
}

// Simple multi-line chart (no libraries)
function drawMultiLineChart(ctx, canvas, x, seriesList) {
  const W = canvas.width;
  const H = canvas.height;

  const padL = 60,
    padR = 20,
    padT = 20,
    padB = 60;

  // Find min/max over all numeric points
  let ymin = Infinity,
    ymax = -Infinity;
  for (const s of seriesList) {
    for (const v of s.values) {
      if (v == null || !Number.isFinite(v)) continue;
      ymin = Math.min(ymin, v);
      ymax = Math.max(ymax, v);
    }
  }
  if (!Number.isFinite(ymin) || !Number.isFinite(ymax) || ymin === ymax) {
    ymin -= 1;
    ymax += 1;
  }

  const xmin = x[0],
    xmax = x[x.length - 1];

  const x2px = (xi) => padL + ((xi - xmin) / (xmax - xmin)) * (W - padL - padR);
  const y2py = (yi) => padT + (1 - (yi - ymin) / (ymax - ymin)) * (H - padT - padB);

  // axes
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#bbb";
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, H - padB);
  ctx.lineTo(W - padR, H - padB);
  ctx.stroke();

  // y labels
  ctx.fillStyle = "#444";
  ctx.font = "12px system-ui";
  const yTicks = 5;
  for (let i = 0; i <= yTicks; i++) {
    const t = i / yTicks;
    const val = ymin + (1 - t) * (ymax - ymin);
    const py = padT + t * (H - padT - padB);
    ctx.strokeStyle = "#eee";
    ctx.beginPath();
    ctx.moveTo(padL, py);
    ctx.lineTo(W - padR, py);
    ctx.stroke();
    ctx.fillText(val.toPrecision(6), 6, py + 4);
  }

  // x label (start/end as dates)
  ctx.fillStyle = "#444";
  const d0 = new Date(xmin);
  const d1 = new Date(xmax);
  ctx.fillText(d0.toLocaleString(), padL, H - 18);
  const endLabel = d1.toLocaleString();
  const endW = ctx.measureText(endLabel).width;
  ctx.fillText(endLabel, W - padR - endW, H - 18);

  // plot lines
  const styles = [
    { dash: [], alpha: 1.0 },
    { dash: [6, 4], alpha: 0.9 },
    { dash: [2, 3], alpha: 0.9 },
    { dash: [10, 3, 2, 3], alpha: 0.9 },
  ];

  seriesList.forEach((s, idx) => {
    const st = styles[idx % styles.length];
    ctx.save();
    ctx.globalAlpha = st.alpha;
    ctx.setLineDash(st.dash);
    ctx.lineWidth = 2;

    const fallback = ["#111", "#1f77b4", "#ff7f0e", "#2ca02c", "#d62728"];
    ctx.strokeStyle = fallback[idx % fallback.length];

    ctx.beginPath();
    let started = false;
    for (let i = 0; i < x.length; i++) {
      const v = s.values[i];
      if (v == null || !Number.isFinite(v)) {
        started = false;
        continue;
      }
      const px = x2px(x[i]);
      const py = y2py(v);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
    ctx.restore();
  });

  // legend
  let lx = padL,
    ly = H - padB + 16;
  ctx.fillStyle = "#111";
  ctx.font = "13px system-ui";
  seriesList.forEach((s, idx) => {
    const color = ["#111", "#1f77b4", "#ff7f0e", "#2ca02c", "#d62728"][idx % 5];
    ctx.fillStyle = color;
    ctx.fillRect(lx, ly - 10, 14, 3);
    ctx.fillStyle = "#111";
    ctx.fillText(s.name, lx + 20, ly - 6);
    lx += ctx.measureText(s.name).width + 50;
    if (lx > W - 250) {
      lx = padL;
      ly += 18;
    }
  });

  ctx.restore();
}
