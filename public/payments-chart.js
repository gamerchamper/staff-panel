/** Revenue growth chart for Payment History — interactive SVG, no external deps. */

export function buildRevenueTimeSeries(transactions) {
  const counted = (transactions || []).filter((t) => !t.excluded);
  const byDay = new Map();

  for (const t of counted) {
    const d = new Date(t.txnDate);
    if (Number.isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const prev = byDay.get(key) || { grossCents: 0, netCents: 0, count: 0 };
    byDay.set(key, {
      grossCents: prev.grossCents + (Number(t.grossCents) || 0),
      netCents: prev.netCents + (Number(t.netCents) || 0),
      count: prev.count + 1,
    });
  }

  const keys = [...byDay.keys()].sort();
  let cumulativeNet = 0;
  let cumulativeGross = 0;

  const points = keys.map((date) => {
    const day = byDay.get(date);
    cumulativeNet += day.netCents;
    cumulativeGross += day.grossCents;
    return {
      date,
      label: formatShortDate(date),
      longLabel: formatLongDate(date),
      dailyNetCents: day.netCents,
      dailyGrossCents: day.grossCents,
      txnCount: day.count,
      cumulativeNetCents: cumulativeNet,
      cumulativeGrossCents: cumulativeGross,
    };
  });

  const last = points[points.length - 1]?.cumulativeNetCents || 0;
  let growthPct = 0;
  if (points.length > 1) {
    const start = points[0].cumulativeNetCents - points[0].dailyNetCents;
    growthPct = start > 0 ? ((last - start) / start) * 100 : last > 0 ? 100 : 0;
  } else if (last > 0) {
    growthPct = 100;
  }
  const peakDay = points.reduce(
    (best, p) => (p.dailyNetCents > (best?.dailyNetCents || 0) ? p : best),
    null
  );

  return {
    points,
    totalNetCents: last,
    totalGrossCents: points[points.length - 1]?.cumulativeGrossCents || 0,
    growthPct,
    peakDay,
    avgDailyNetCents: points.length ? Math.round(last / points.length) : 0,
  };
}

function formatShortDate(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatLongDate(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** @param {number} maxCents largest value on axis (cents) */
function niceMoneyStepCents(maxCents) {
  const max = Math.max(0, maxCents) / 100;
  if (max <= 0) return 100;
  const rough = max / 5;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step =
    norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return Math.max(100, step * mag * 100);
}

function moneyAxisLabel(cents, formatMoney) {
  return formatMoney(cents).replace(/\.00$/, '');
}

function chartUid() {
  return `pay-${Math.random().toString(36).slice(2, 9)}`;
}

function computeYScale(maxCents, minCents = 0) {
  const span = Math.max(maxCents - minCents, 1);
  const step = niceMoneyStepCents(span);
  const yMin = minCents < 0 ? Math.floor(minCents / step) * step : 0;
  const yMax = Math.ceil(maxCents / step) * step || step;
  const yTop = Math.max(yMax, yMin + step);
  return { yMin, yTop, step };
}

export function renderPaymentGrowthChart(container, series, formatMoney) {
  if (!container) return;
  const { points, totalNetCents, growthPct, peakDay, avgDailyNetCents } = series;

  if (!points.length) {
    container.innerHTML = `
      <div class="payment-growth-empty">
        <span class="payment-growth-empty-icon">📈</span>
        <p>No counted transactions in this period yet.</p>
        <p class="muted">Sync Stripe or PayPal to populate the chart.</p>
      </div>`;
    return;
  }

  const uid = chartUid();
  let viewMode = 'both';

  const W = 800;
  const H = 200;
  const pad = { top: 16, right: 16, bottom: 32, left: 56 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  function getScales(mode) {
    const cumVals = points.map((p) => p.cumulativeNetCents);
    const dailyVals = points.map((p) => p.dailyNetCents);
    const minCum = Math.min(0, ...cumVals);
    const maxCum = Math.max(...cumVals, 1);
    const minDaily = Math.min(0, ...dailyVals);
    const maxDaily = Math.max(...dailyVals, 1);

    if (mode === 'daily') {
      return { cum: null, daily: computeYScale(maxDaily, minDaily), mode };
    }
    if (mode === 'cumulative') {
      return { cum: computeYScale(maxCum, minCum), daily: null, mode };
    }
    return {
      cum: computeYScale(maxCum, minCum),
      daily: computeYScale(maxDaily, minDaily),
      mode: 'both',
    };
  }

  function yAt(value, scale) {
    const { yMin, yTop } = scale;
    const span = yTop - yMin || 1;
    return pad.top + plotH - ((value - yMin) / span) * plotH;
  }

  function renderSvg(mode) {
    const scales = getScales(mode);
    const n = points.length;
    const xAt = (i) => pad.left + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
    const bandW = Math.max(plotW / n, 8);

    const primary = scales.cum || scales.daily;
    const gridLines = [];
    for (let v = primary.yMin; v <= primary.yTop; v += primary.step) {
      const y = yAt(v, primary);
      gridLines.push(
        `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" class="payment-chart-grid"/>`
      );
      gridLines.push(
        `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" class="payment-chart-axis-label">${moneyAxisLabel(v, formatMoney)}</text>`
      );
    }

    let bars = '';
    if (scales.daily && mode !== 'cumulative') {
      const barW = Math.max(4, Math.min(20, bandW * 0.65));
      bars = points
        .map((p, i) => {
          const x = xAt(i);
          const y0 = yAt(0, scales.daily);
          const y1 = yAt(p.dailyNetCents, scales.daily);
          const top = Math.min(y0, y1);
          const h = Math.max(2, Math.abs(y0 - y1));
          return `<rect class="payment-chart-bar" data-idx="${i}" fill="url(#${uid}-bar)" x="${x - barW / 2}" y="${top}" width="${barW}" height="${h}" rx="2"/>`;
        })
        .join('');
    }

    let area = '';
    let line = '';
    let dots = '';
    if (scales.cum && mode !== 'daily') {
      const linePts = points.map((p, i) => `${xAt(i)},${yAt(p.cumulativeNetCents, scales.cum)}`).join(' ');
      const yBase = yAt(0, scales.cum);
      area = `<polygon class="payment-chart-area" fill="url(#${uid}-area)" points="${pad.left},${yBase} ${linePts} ${pad.left + plotW},${yBase}"/>`;
      line = `<polyline class="payment-chart-line" points="${linePts}"/>`;
      dots = points
        .map((p, i) => {
          const x = xAt(i);
          const y = yAt(p.cumulativeNetCents, scales.cum);
          return `<circle class="payment-chart-dot" data-idx="${i}" cx="${x}" cy="${y}" r="4"/>`;
        })
        .join('');
    }

    const hits = points
      .map(
        (_, i) =>
          `<rect class="payment-chart-hit" data-idx="${i}" x="${xAt(i) - bandW / 2}" y="${pad.top}" width="${bandW}" height="${plotH}" fill="transparent"/>`
      )
      .join('');

    const xLabelStep = n <= 6 ? 1 : Math.ceil(n / 6);
    const xLabels = points
      .filter((_, i) => i % xLabelStep === 0 || i === n - 1)
      .map((p) => {
        const i = points.indexOf(p);
        return `<text x="${xAt(i)}" y="${H - 8}" text-anchor="middle" class="payment-chart-axis-label">${p.label}</text>`;
      })
      .join('');

    return { gridLines, bars, area, line, dots, hits, xLabels, xAt, scales };
  }

  const growthClass = growthPct >= 0 ? 'up' : 'down';
  const growthSign = growthPct >= 0 ? '+' : '';

  container.innerHTML = `
    <div class="payment-growth-head">
      <div>
        <h3 class="payment-growth-title">Revenue growth</h3>
        <p class="muted payment-growth-sub">Hover points for daily and cumulative totals</p>
      </div>
      <div class="payment-growth-kpis">
        <div class="payment-growth-kpi">
          <span class="payment-growth-kpi-label">Period net</span>
          <span class="payment-growth-kpi-value">${formatMoney(totalNetCents)}</span>
        </div>
        <div class="payment-growth-kpi">
          <span class="payment-growth-kpi-label">Growth</span>
          <span class="payment-growth-kpi-value ${growthClass}">${growthSign}${growthPct.toFixed(1)}%</span>
        </div>
        <div class="payment-growth-kpi">
          <span class="payment-growth-kpi-label">Avg / day</span>
          <span class="payment-growth-kpi-value">${formatMoney(avgDailyNetCents)}</span>
        </div>
        ${
          peakDay
            ? `<div class="payment-growth-kpi">
          <span class="payment-growth-kpi-label">Best day</span>
          <span class="payment-growth-kpi-value">${peakDay.label} · ${formatMoney(peakDay.dailyNetCents)}</span>
        </div>`
            : ''
        }
      </div>
    </div>
    <div class="payment-chart-toolbar">
      <div class="payment-chart-mode" role="tablist">
        <button type="button" class="payment-chart-mode-btn active" data-mode="both">Both</button>
        <button type="button" class="payment-chart-mode-btn" data-mode="cumulative">Cumulative</button>
        <button type="button" class="payment-chart-mode-btn" data-mode="daily">Daily</button>
      </div>
      <div class="payment-growth-legend">
        <span><i class="payment-legend-swatch bar"></i> Daily net</span>
        <span><i class="payment-legend-swatch line"></i> Cumulative net</span>
      </div>
    </div>
    <div class="payment-growth-chart-wrap" id="${uid}-wrap">
      <svg id="${uid}-svg" class="payment-growth-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="application" aria-label="Revenue growth chart">
        <defs>
          <linearGradient id="${uid}-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.35"/>
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="${uid}-bar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#5eead4" stop-opacity="0.85"/>
            <stop offset="100%" stop-color="#14b8a6" stop-opacity="0.4"/>
          </linearGradient>
        </defs>
        <g id="${uid}-plot"></g>
      </svg>
      <div class="payment-chart-crosshair" id="${uid}-cross" hidden></div>
      <div class="payment-chart-tooltip" id="${uid}-tip" hidden></div>
    </div>`;

  const wrap = container.querySelector(`#${uid}-wrap`);
  const plotG = container.querySelector(`#${uid}-plot`);
  const tipEl = container.querySelector(`#${uid}-tip`);
  const crossEl = container.querySelector(`#${uid}-cross`);
  const svgEl = container.querySelector(`#${uid}-svg`);

  let activeIdx = -1;
  let layout = renderSvg(viewMode);

  function paintPlot() {
    const { gridLines, bars, area, line, dots, hits, xLabels } = layout;
    plotG.innerHTML = `
      ${gridLines.join('')}
      ${area}
      ${bars}
      ${line}
      ${hits}
      ${dots}
      ${xLabels}`;
    plotG.querySelectorAll('.payment-chart-dot, .payment-chart-bar').forEach((el) => {
      el.classList.toggle('is-active', Number(el.dataset.idx) === activeIdx);
    });
  }

  function tooltipHtml(p) {
    return `
      <div class="payment-chart-tip-date">${p.longLabel}</div>
      <div class="payment-chart-tip-row"><span>Daily net</span><strong>${formatMoney(p.dailyNetCents)}</strong></div>
      <div class="payment-chart-tip-row"><span>Cumulative</span><strong>${formatMoney(p.cumulativeNetCents)}</strong></div>
      <div class="payment-chart-tip-row"><span>Transactions</span><strong>${p.txnCount}</strong></div>
      <div class="payment-chart-tip-row muted"><span>Gross (day)</span><span>${formatMoney(p.dailyGrossCents)}</span></div>`;
  }

  function anchorY(i) {
    const { scales } = layout;
    if (scales.cum && viewMode !== 'daily') {
      return yAt(points[i].cumulativeNetCents, scales.cum);
    }
    if (scales.daily) {
      return yAt(points[i].dailyNetCents, scales.daily);
    }
    return pad.top + plotH / 2;
  }

  function showTip(i) {
    if (i < 0 || i >= points.length) {
      hideTip();
      return;
    }
    activeIdx = i;
    paintPlot();
    const p = points[i];
    const x = layout.xAt(i);
    const y = anchorY(i);
    const svgRect = svgEl.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const scaleY = svgRect.height / H;
    const px = (x / W) * svgRect.width + (svgRect.left - wrapRect.left);
    const pyPoint = y * scaleY + (svgRect.top - wrapRect.top);
    const plotTop = pad.top * scaleY + (svgRect.top - wrapRect.top);

    tipEl.innerHTML = tooltipHtml(p);
    tipEl.hidden = false;

    const tipW = tipEl.offsetWidth || 180;
    const tipH = tipEl.offsetHeight || 120;
    let left = px + 12;
    if (left + tipW > wrapRect.width - 8) left = px - tipW - 12;
    let top = pyPoint - tipH - 10;
    if (top < 8) top = pyPoint + 14;
    tipEl.style.left = `${Math.max(8, left)}px`;
    tipEl.style.top = `${Math.max(8, top)}px`;

    crossEl.hidden = false;
    crossEl.style.left = `${px}px`;
    crossEl.style.height = `${plotH * scaleY}px`;
    crossEl.style.top = `${plotTop}px`;
  }

  function hideTip() {
    activeIdx = -1;
    tipEl.hidden = true;
    crossEl.hidden = true;
    paintPlot();
  }

  function indexFromEvent(e) {
    const rect = svgEl.getBoundingClientRect();
    const xSvg = ((e.clientX - rect.left) / rect.width) * W;
    const n = points.length;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(layout.xAt(i) - xSvg);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  paintPlot();

  function onPointer(e) {
    if (e.touches?.length > 1) return;
    const clientX = e.touches?.[0]?.clientX ?? e.clientX;
    showTip(indexFromEvent({ clientX }));
  }

  wrap.addEventListener('mousemove', onPointer);
  wrap.addEventListener('mouseleave', hideTip);
  wrap.addEventListener('touchstart', onPointer, { passive: true });
  wrap.addEventListener('touchmove', onPointer, { passive: true });
  wrap.addEventListener('touchend', hideTip);

  container.querySelectorAll('.payment-chart-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      viewMode = btn.dataset.mode || 'both';
      container.querySelectorAll('.payment-chart-mode-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      layout = renderSvg(viewMode);
      hideTip();
      paintPlot();
    });
  });
}
