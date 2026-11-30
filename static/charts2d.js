/**
 * ResViz Interactive 2D Simulation Curves Studio (Zero Dependencies).
 *
 * Supports:
 *  - Multi-case comparison overlays (solid / dashed / dotted per loaded case)
 *  - Engineering presets (Overview 4-Panel, Pressures, Rates, Ratios, Cumulatives, Custom)
 *  - Years vs. Days X-axis, Linear vs. Log Y-axis
 *  - Synchronized interactive hover crosshair readout across all visible charts
 *  - One-click Export to CSV and Export to SVG
 */

const SERIES_COLORS = [
  "#38bdf8", "#f472b6", "#22c55e", "#facc15", "#a78bfa",
  "#fb923c", "#2dd4bf", "#f87171", "#60a5fa", "#c084fc"
];
const CASE_DASHES = ["", "6,3", "2,3", "9,3,2,3"];

class CurvesStudio2D {
  constructor(container, readoutEl) {
    this.container = container;
    this.readoutEl = readoutEl;
    this.caseSummaries = []; // [{case_id, name, units, vectors}]
    this.preset = "overview";
    this.customVectors = [];
    this.xUnit = "years";
    this.logY = false;
    this.hoverTime = null;
    this._lastPanels = [];
  }

  setData(caseSummaries) {
    this.caseSummaries = caseSummaries;
    this.render();
  }

  _allAvailableVectors() {
    const set = new Set();
    for (const c of this.caseSummaries) {
      for (const k of Object.keys(c.vectors || {})) {
        if (k !== "TIME") set.add(k);
      }
    }
    return Array.from(set);
  }

  _findMatching(patterns) {
    const avail = this._allAvailableVectors();
    const out = [];
    for (const pat of patterns) {
      for (const k of avail) {
        if (pat.test(k) && !out.includes(k)) out.push(k);
      }
    }
    return out;
  }

  _buildPanels() {
    if (!this.caseSummaries.length) return [];

    if (this.preset === "overview") {
      const panels = [];
      const injBhp = this._findMatching([/^WBHP:.*INJ/i]).slice(0, 6);
      const prodBhp = this._findMatching([/^WBHP:.*PROD/i]).slice(0, 6);
      const allBhp = this._findMatching([/^FPR$/, /^WBHP:/]).slice(0, 6);
      const oilRates = this._findMatching([/^FOPR$/, /^FOPRH$/, /^WOPR:.*PROD/i, /^WOPR:/]).slice(0, 4);
      const waterRates = this._findMatching([/^FWPR$/, /^FWPRH$/, /^FWIR$/]).slice(0, 4);
      const ratios = this._findMatching([/^FWCT$/, /^FWCTH$/, /^FGOR$/, /^WGOR:.*PROD/i, /^WWCT:.*PROD/i]).slice(0, 4);
      const fpr = this._findMatching([/^FPR$/]);

      if (injBhp.length) panels.push({ title: "Injector BHP", vectors: injBhp });
      if (prodBhp.length) panels.push({ title: "Producer BHP", vectors: prodBhp });
      if (!injBhp.length && !prodBhp.length && allBhp.length) {
        panels.push({ title: "Field & Well Pressures", vectors: allBhp });
      }
      if (oilRates.length) panels.push({ title: "Oil Production Rate", vectors: oilRates });
      if (ratios.length) panels.push({ title: "Water Cut / Producing GOR", vectors: ratios });
      if (panels.length < 4 && waterRates.length) panels.push({ title: "Water Production / Injection Rate", vectors: waterRates });
      if (panels.length < 4 && fpr.length) panels.push({ title: "Field Average Pressure (FPR)", vectors: fpr });
      if (!panels.length) {
        const first = this._allAvailableVectors().slice(0, 4);
        first.forEach(v => panels.push({ title: v, vectors: [v] }));
      }
      return panels;
    }

    if (this.preset === "pressures") {
      return [
        { title: "Field Average Pressure (FPR)", vectors: this._findMatching([/^FPR$/]) },
        { title: "Well Bottom-Hole Pressures (WBHP — first 8)", vectors: this._findMatching([/^WBHP:/]).slice(0, 8) }
      ].filter(p => p.vectors.length);
    }

    if (this.preset === "rates") {
      return [
        { title: "Oil Rates (FOPR / FOPRH / WOPR)", vectors: this._findMatching([/^FOPR$/, /^FOPRH$/, /^WOPR:.*PROD/i, /^WOPR:/]).slice(0, 6) },
        { title: "Gas Rates (FGPR / FGIR)", vectors: this._findMatching([/^FGPR$/, /^FGPRH$/, /^FGIR$/]).slice(0, 6) },
        { title: "Water Rates (FWPR / FWIR)", vectors: this._findMatching([/^FWPR$/, /^FWPRH$/, /^FWIR$/, /^FWIRH$/]).slice(0, 6) }
      ].filter(p => p.vectors.length);
    }

    if (this.preset === "ratios") {
      return [
        { title: "Gas-Oil Ratio (FGOR / WGOR)", vectors: this._findMatching([/^FGOR$/, /^FGORH$/, /^WGOR:.*PROD/i, /^WGOR:/]).slice(0, 6) },
        { title: "Water Cut (FWCT / WWCT)", vectors: this._findMatching([/^FWCT$/, /^FWCTH$/, /^WWCT:.*PROD/i, /^WWCT:/]).slice(0, 6) }
      ].filter(p => p.vectors.length);
    }

    if (this.preset === "cumulatives") {
      return [
        { title: "Cumulative Oil (FOPT)", vectors: this._findMatching([/^FOPT$/, /^FOPTH$/]).slice(0, 4) },
        { title: "Cumulative Gas (FGPT / FGIT)", vectors: this._findMatching([/^FGPT$/, /^FGIT$/]).slice(0, 4) },
        { title: "Cumulative Water (FWPT / FWIT)", vectors: this._findMatching([/^FWPT$/, /^FWPTH$/, /^FWIT$/, /^FWITH$/]).slice(0, 4) }
      ].filter(p => p.vectors.length);
    }

    // Custom selection
    const vecs = this.customVectors.length ? this.customVectors : this._allAvailableVectors().slice(0, 3);
    return [{ title: `Custom Comparison (${vecs.join(", ")})`, vectors: vecs }];
  }

  render() {
    const panels = this._buildPanels();
    this._lastPanels = panels;
    this.container.innerHTML = "";

    if (!panels.length) {
      this.container.className = "charts-grid single";
      this.container.innerHTML = `<div class="chart-card" style="padding:36px;text-align:center;color:var(--muted);">No 2D summary vectors available. Check one or more loaded cases in the sidebar.</div>`;
      return;
    }

    this.container.className = panels.length === 1 ? "charts-grid single" : "charts-grid";
    const W = panels.length === 1 ? 920 : 480;
    const H = panels.length === 1 ? 370 : 255;

    for (const panel of panels) {
      const card = document.createElement("div");
      card.className = "chart-card";
      card.innerHTML = this._buildPanelSvg(panel, W, H);
      this.container.appendChild(card);

      const svg = card.querySelector("svg");
      svg.addEventListener("mousemove", e => {
        const rect = svg.getBoundingClientRect();
        const vb = svg.viewBox.baseVal;
        const padL = 62, padR = 16;
        const xSvg = ((e.clientX - rect.left) / rect.width) * vb.width;
        const frac = Math.max(0, Math.min(1, (xSvg - padL) / (vb.width - padL - padR)));
        const maxT = parseFloat(svg.dataset.maxt || "1");
        this.hoverTime = frac * maxT;
        this._updateCrosshairsAndReadout();
      });
      svg.addEventListener("mouseleave", () => {
        this.hoverTime = null;
        this._updateCrosshairsAndReadout();
      });
    }
  }

  _buildPanelSvg(panel, W, H) {
    const padL = 62, padR = 16, padT = 36, padB = 30;
    const pw = W - padL - padR, ph = H - padT - padB;
    const timeDiv = this.xUnit === "years" ? 365.0 : 1.0;

    // Collect curves across all selected cases x panel vectors
    const curves = [];
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    let unitLabel = "";

    this.caseSummaries.forEach((cs, cIdx) => {
      const tRaw = cs.vectors["TIME"] || [];
      if (!tRaw.length) return;
      const dash = CASE_DASHES[cIdx % CASE_DASHES.length];

      panel.vectors.forEach((vKey, vIdx) => {
        const yRaw = cs.vectors[vKey];
        if (!yRaw || !yRaw.length) return;
        if (!unitLabel && cs.units && cs.units[vKey]) unitLabel = cs.units[vKey];

        // Skip t=0 rate/BHP zero if step 0 is 0 and step 1 > 0 for clean well plots
        const skip0 = (vKey.startsWith("WBHP") || vKey.startsWith("WOPR") || vKey.startsWith("WGOR") || vKey.startsWith("FOPR")) && yRaw.length > 1 && yRaw[0] === 0 && yRaw[1] > 0;
        const start = skip0 ? 1 : 0;

        const pts = [];
        for (let i = start; i < Math.min(tRaw.length, yRaw.length); i++) {
          const xv = tRaw[i] / timeDiv;
          const yv = yRaw[i];
          if (yv === null || yv === undefined || Number.isNaN(yv)) continue;
          if (this.logY && yv <= 0) continue;
          const yPlot = this.logY ? Math.log10(yv) : yv;
          if (xv < xmin) xmin = xv;
          if (xv > xmax) xmax = xv;
          if (yPlot < ymin) ymin = yPlot;
          if (yPlot > ymax) ymax = yPlot;
          pts.push([xv, yv, yPlot]);
        }
        if (pts.length) {
          const color = this.caseSummaries.length > 1 && panel.vectors.length === 1
            ? SERIES_COLORS[cIdx % SERIES_COLORS.length]
            : SERIES_COLORS[(vIdx + cIdx * 2) % SERIES_COLORS.length];
          const label = this.caseSummaries.length > 1 ? `${cs.name} · ${vKey}` : vKey;
          curves.push({ label, color, dash, pts, vKey, caseName: cs.name });
        }
      });
    });

    if (!curves.length) {
      return `<div style="padding:20px;color:var(--muted);text-align:center;">No data for ${panel.title}</div>`;
    }

    if (xmin === xmax) xmax = xmin + 1;
    if (ymin === ymax) { ymax = ymin + 1; }
    const yPad = (ymax - ymin) * 0.08;
    const yLo = this.logY ? ymin - yPad : (ymin >= 0 ? Math.max(0, ymin - yPad) : ymin - yPad);
    const yHi = ymax + yPad;

    const sx = x => padL + ((x - xmin) / (xmax - xmin)) * pw;
    const sy = yp => padT + ph - ((yp - yLo) / (yHi - yLo)) * ph;
    const fmtY = yp => {
      const v = this.logY ? Math.pow(10, yp) : yp;
      if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + "M";
      if (Math.abs(v) >= 1e3) return Math.round(v).toLocaleString();
      if (Math.abs(v) >= 10) return v.toFixed(1);
      return v.toFixed(2);
    };

    let s = `<svg viewBox="0 0 ${W} ${H}" data-maxt="${xmax}" data-mint="${xmin}" style="width:100%;height:auto;display:block;cursor:crosshair;">`;
    s += `<text x="${padL}" y="15" fill="var(--text)" font-size="12.5" font-weight="700">${panel.title}</text>`;
    if (unitLabel) {
      s += `<text x="${W - padR}" y="15" text-anchor="end" fill="var(--muted)" font-size="10.5">${unitLabel}${this.logY ? " (log10)" : ""}</text>`;
    }

    // Legend row
    let lx = padL;
    for (const c of curves.slice(0, 5)) {
      const dashAttr = c.dash ? ` stroke-dasharray="${c.dash}"` : "";
      s += `<line x1="${lx}" y1="27" x2="${lx + 14}" y2="27" stroke="${c.color}" stroke-width="2.4"${dashAttr}/>`;
      s += `<text x="${lx + 18}" y="30" fill="var(--muted)" font-size="10">${c.label}</text>`;
      lx += 22 + c.label.length * 5.8 + 10;
    }

    // Gridlines
    for (let i = 0; i <= 4; i++) {
      const yp = yLo + (i / 4) * (yHi - yLo);
      const ypx = sy(yp);
      s += `<line x1="${padL}" y1="${ypx.toFixed(1)}" x2="${W - padR}" y2="${ypx.toFixed(1)}" stroke="var(--border)" stroke-width="0.7"/>`;
      s += `<text x="${padL - 6}" y="${(ypx + 3.5).toFixed(1)}" text-anchor="end" fill="var(--muted)" font-size="10">${fmtY(yp)}</text>`;
    }
    for (let i = 0; i <= 5; i++) {
      const xv = xmin + (i / 5) * (xmax - xmin);
      const xpx = sx(xv);
      s += `<line x1="${xpx.toFixed(1)}" y1="${padT}" x2="${xpx.toFixed(1)}" y2="${padT + ph}" stroke="var(--border)" stroke-width="0.5"/>`;
      s += `<text x="${xpx.toFixed(1)}" y="${H - 12}" text-anchor="middle" fill="var(--muted)" font-size="10">${this.xUnit === "years" ? xv.toFixed(1) + "y" : Math.round(xv) + "d"}</text>`;
    }

    // Polylines
    for (const c of curves) {
      const ptsStr = c.pts.map(p => `${sx(p[0]).toFixed(1)},${sy(p[2]).toFixed(1)}`).join(" ");
      const dashAttr = c.dash ? ` stroke-dasharray="${c.dash}"` : "";
      s += `<polyline fill="none" stroke="${c.color}" stroke-width="2.1"${dashAttr} points="${ptsStr}"/>`;
    }

    // Dynamic crosshair placeholder
    s += `<line class="xhair" x1="-10" y1="${padT}" x2="-10" y2="${padT + ph}" stroke="var(--text)" stroke-opacity="0.45" stroke-width="1" style="display:none"/>`;
    s += `</svg>`;
    return s;
  }

  _updateCrosshairsAndReadout() {
    const svgs = this.container.querySelectorAll("svg");
    if (this.hoverTime === null) {
      svgs.forEach(s => { const l = s.querySelector(".xhair"); if (l) l.style.display = "none"; });
      this.readoutEl.textContent = "Hover any 2D curve to inspect exact values across all overlaid cases.";
      return;
    }

    const timeDiv = this.xUnit === "years" ? 365.0 : 1.0;
    const tTarget = this.hoverTime;

    svgs.forEach(svg => {
      const xmin = parseFloat(svg.dataset.mint || "0");
      const xmax = parseFloat(svg.dataset.maxt || "1");
      const vb = svg.viewBox.baseVal;
      const padL = 62, padR = 16;
      const frac = Math.max(0, Math.min(1, (tTarget - xmin) / Math.max(1e-9, xmax - xmin)));
      const xpx = padL + frac * (vb.width - padL - padR);
      const l = svg.querySelector(".xhair");
      if (l) {
        l.setAttribute("x1", xpx.toFixed(1));
        l.setAttribute("x2", xpx.toFixed(1));
        l.style.display = "block";
      }
    });

    // Build readout summary at nearest timestep
    const chips = [`<b>${this.xUnit === "years" ? `Year ${tTarget.toFixed(2)}` : `Day ${Math.round(tTarget)}`}</b>`];
    const shownVectors = new Set();
    for (const p of this._lastPanels) p.vectors.forEach(v => shownVectors.add(v));

    for (const cs of this.caseSummaries) {
      const tArr = cs.vectors["TIME"] || [];
      if (!tArr.length) continue;
      let bestI = 0, bestD = Infinity;
      for (let i = 0; i < tArr.length; i++) {
        const d = Math.abs(tArr[i] / timeDiv - tTarget);
        if (d < bestD) { bestD = d; bestI = i; }
      }
      for (const vk of shownVectors) {
        const arr = cs.vectors[vk];
        if (!arr || bestI >= arr.length) continue;
        const val = arr[bestI];
        const f = Math.abs(val) >= 100 ? val.toFixed(1) : val.toFixed(3);
        const lbl = this.caseSummaries.length > 1 ? `${cs.name}.${vk}` : vk;
        chips.push(`<span>${lbl}: <b style="color:var(--text)">${f}</b></span>`);
      }
    }
    this.readoutEl.innerHTML = chips.slice(0, 10).join(" &nbsp;|&nbsp; ");
  }

  exportCsv() {
    if (!this.caseSummaries.length) return;
    const cs = this.caseSummaries[0];
    const keys = Object.keys(cs.vectors);
    const n = (cs.vectors["TIME"] || []).length;
    const rows = [keys.join(",")];
    for (let i = 0; i < n; i++) {
      rows.push(keys.map(k => cs.vectors[k][i] ?? "").join(","));
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${cs.name}_summary.csv`;
    a.click();
  }

  exportSvg() {
    const svg = this.container.querySelector("svg");
    if (!svg) return;
    const clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const blob = new Blob([clone.outerHTML], { type: "image/svg+xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `resviz_2d_chart.svg`;
    a.click();
  }
}

window.CurvesStudio2D = CurvesStudio2D;
