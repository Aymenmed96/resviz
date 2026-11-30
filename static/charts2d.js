/**
 * ResViz Interactive 2D Simulation Curves Studio (Zero Dependencies).
 *
 * Features:
 *  - Full ECLIPSE / INTERSECT engineering names in chart titles, legends, Y-axis labels, and hover readouts
 *  - Explicit X-axis (Time) and rotated Y-axis (Property + Unit) titles on every chart
 *  - Horizontal top/bottom split whenever 2 charts are displayed (full screen width for each curve)
 *  - Auto / Split Horizontally / Overlay layout modes for Custom Selection
 *  - Per-chart Enlarge modal (1180x560 interactive view) + 2x Retina PNG & SVG export
 *  - Multi-case comparison overlays, Years/Days X-axis, Log Y, synchronized crosshair, CSV export
 */

const SERIES_COLORS = [
  "#38bdf8", "#f472b6", "#22c55e", "#facc15", "#a78bfa",
  "#fb923c", "#2dd4bf", "#f87171", "#60a5fa", "#c084fc"
];
const CASE_DASHES = ["", "6,3", "2,3", "9,3,2,3"];

// Standard ECLIPSE / INTERSECT Summary Mnemonic Dictionary (for human-readable graph titles & axes)
const SUMMARY_EXACT_NAMES = {
  TIME: "Simulation Time",
  YEARS: "Simulation Time (Years)",
  TCPU: "CPU Time",
  TIMESTEP: "Timestep Size",
  FPR: "Field Average Pressure",
  FPRH: "Field Average Pressure (History)",
  FOE: "Field Oil Recovery Efficiency",
  FOIP: "Field Oil In Place",
  FGIP: "Field Gas In Place",
  FWIP: "Field Water In Place",
  FGPV: "Field Hydrocarbon Pore Volume",
  FHPV: "Field Hydrocarbon Pore Volume",
  FOPR: "Field Oil Production Rate",
  FOPRH: "Field Oil Production Rate (History)",
  FOPT: "Field Oil Production Total",
  FOPTH: "Field Oil Production Total (History)",
  FWPR: "Field Water Production Rate",
  FWPRH: "Field Water Production Rate (History)",
  FWPT: "Field Water Production Total",
  FWPTH: "Field Water Production Total (History)",
  FWIR: "Field Water Injection Rate",
  FWIRH: "Field Water Injection Rate (History)",
  FWIT: "Field Water Injection Total",
  FWITH: "Field Water Injection Total (History)",
  FGPR: "Field Gas Production Rate",
  FGPRH: "Field Gas Production Rate (History)",
  FGPT: "Field Gas Production Total",
  FGPTH: "Field Gas Production Total (History)",
  FGIR: "Field Gas Injection Rate",
  FGIRH: "Field Gas Injection Rate (History)",
  FGIT: "Field Gas Injection Total",
  FGITH: "Field Gas Injection Total (History)",
  FLPR: "Field Liquid Production Rate",
  FLPRH: "Field Liquid Production Rate (History)",
  FLPT: "Field Liquid Production Total",
  FLPTH: "Field Liquid Production Total (History)",
  FVPR: "Field Voidage Production Rate",
  FVIR: "Field Voidage Injection Rate",
  FVPT: "Field Voidage Production Total",
  FVIT: "Field Voidage Injection Total",
  FWCT: "Field Water Cut",
  FWCTH: "Field Water Cut (History)",
  FGOR: "Field Gas-Oil Ratio",
  FGORH: "Field Gas-Oil Ratio (History)",
  FWGR: "Field Water-Gas Ratio",
  FOIR: "Field Oil Injection Rate",
  FOIT: "Field Oil Injection Total",
  WBHP: "Well Bottom-Hole Pressure",
  WBHPH: "Well Bottom-Hole Pressure (History)",
  WTHP: "Well Tubing-Head Pressure",
  WTHPH: "Well Tubing-Head Pressure (History)",
  WOPR: "Well Oil Production Rate",
  WOPRH: "Well Oil Production Rate (History)",
  WOPT: "Well Oil Production Total",
  WOPTH: "Well Oil Production Total (History)",
  WWPR: "Well Water Production Rate",
  WWPRH: "Well Water Production Rate (History)",
  WWPT: "Well Water Production Total",
  WWPTH: "Well Water Production Total (History)",
  WWIR: "Well Water Injection Rate",
  WWIRH: "Well Water Injection Rate (History)",
  WWIT: "Well Water Injection Total",
  WWITH: "Well Water Injection Total (History)",
  WGPR: "Well Gas Production Rate",
  WGPRH: "Well Gas Production Rate (History)",
  WGPT: "Well Gas Production Total",
  WGPTH: "Well Gas Production Total (History)",
  WGIR: "Well Gas Injection Rate",
  WGIRH: "Well Gas Injection Rate (History)",
  WGIT: "Well Gas Injection Total",
  WGITH: "Well Gas Injection Total (History)",
  WLPR: "Well Liquid Production Rate",
  WLPRH: "Well Liquid Production Rate (History)",
  WLPT: "Well Liquid Production Total",
  WLPTH: "Well Liquid Production Total (History)",
  WVPR: "Well Voidage Production Rate",
  WVIR: "Well Voidage Injection Rate",
  WVPT: "Well Voidage Production Total",
  WVIT: "Well Voidage Injection Total",
  WWCT: "Well Water Cut",
  WWCTH: "Well Water Cut (History)",
  WGOR: "Well Gas-Oil Ratio",
  WGORH: "Well Gas-Oil Ratio (History)",
  WWGR: "Well Water-Gas Ratio",
  WPI: "Well Productivity Index",
  WSTAT: "Well Status",
  WBP: "Well Block Pressure",
  WBP4: "Well 4-Point Average Pressure",
  WBP9: "Well 9-Point Average Pressure",
  RPR: "Region Average Pressure",
  ROIP: "Region Oil In Place",
  RGIP: "Region Gas In Place",
  RWIP: "Region Water In Place",
  ROE: "Region Oil Recovery Efficiency",
  BPR: "Block Pressure",
  BSWAT: "Block Water Saturation",
  BSGAS: "Block Gas Saturation",
  BSOIL: "Block Oil Saturation"
};

function expandSummaryBaseName(kw) {
  const up = String(kw || "").toUpperCase();
  if (SUMMARY_EXACT_NAMES[up]) return SUMMARY_EXACT_NAMES[up];

  // Automatic compositional expansion for standard ECLIPSE mnemonics: [Scope][Fluid][Dir][Kind][H?]
  const m = up.match(/^([FWGRBC])([OWGLV])([PI])([RT])(H?)$/);
  if (m) {
    const scopes = { F: "Field", W: "Well", G: "Group", R: "Region", B: "Block", C: "Connection" };
    const fluids = { O: "Oil", W: "Water", G: "Gas", L: "Liquid", V: "Voidage" };
    const dirs = { P: "Production", I: "Injection" };
    const kinds = { R: "Rate", T: "Total" };
    return `${scopes[m[1]]} ${fluids[m[2]]} ${dirs[m[3]]} ${kinds[m[4]]}${m[5] ? " (History)" : ""}`;
  }
  const mRatio = up.match(/^([FWGR])(WCT|GOR|WGR|PR|BHP|THP)(H?)$/);
  if (mRatio) {
    const scopes = { F: "Field", W: "Well", G: "Group", R: "Region" };
    const metrics = {
      WCT: "Water Cut", GOR: "Gas-Oil Ratio", WGR: "Water-Gas Ratio",
      PR: "Average Pressure", BHP: "Bottom-Hole Pressure", THP: "Tubing-Head Pressure"
    };
    return `${scopes[mRatio[1]]} ${metrics[mRatio[2]]}${mRatio[3] ? " (History)" : ""}`;
  }
  return kw;
}

function formatVectorFullName(vKey, includeCode = false) {
  const parts = String(vKey || "").split(":");
  const base = parts[0];
  const entity = parts.slice(1).join(":");
  const fullBase = expandSummaryBaseName(base);
  const readable = entity ? `${fullBase} — ${entity}` : fullBase;
  if (includeCode && fullBase !== base) return `${readable} (${vKey})`;
  return readable;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

class CurvesStudio2D {
  constructor(container, readoutEl) {
    this.container = container;
    this.readoutEl = readoutEl;
    this.caseSummaries = []; // [{case_id, name, units, vectors}]
    this.preset = "overview";
    this.customVectors = [];
    this.customLayout = "auto"; // "auto" | "split" | "overlay"
    this.xUnit = "years";
    this.logY = false;
    this.hoverTime = null;
    this._lastPanels = [];
    this._modalPanel = null;

    this._bindModalEvents();
  }

  _bindModalEvents() {
    const modal = document.getElementById("chartModal");
    if (!modal) return;
    const closeBtn = document.getElementById("btnModalClose");
    const pngBtn = document.getElementById("btnModalExportPng");
    const svgBtn = document.getElementById("btnModalExportSvg");

    if (closeBtn) closeBtn.addEventListener("click", () => this.closeModal());
    modal.addEventListener("click", e => {
      if (e.target === modal) this.closeModal();
    });
    window.addEventListener("keydown", e => {
      if (e.key === "Escape" && modal.style.display !== "none") this.closeModal();
    });
    if (pngBtn) {
      pngBtn.addEventListener("click", () => {
        const svg = document.querySelector("#chartModalBody svg");
        if (svg) this._exportSvgElementToPng(svg, this._modalPanel ? this._modalPanel.title : "resviz_chart");
      });
    }
    if (svgBtn) {
      svgBtn.addEventListener("click", () => {
        const svg = document.querySelector("#chartModalBody svg");
        if (svg) this._exportSvgElementToSvg(svg, this._modalPanel ? this._modalPanel.title : "resviz_chart");
      });
    }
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

  _getVectorUnit(vKey) {
    for (const c of this.caseSummaries) {
      if (c.units && c.units[vKey]) return String(c.units[vKey]).trim();
    }
    return "";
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

  _derivePanelTitleAndYAxis(vectors, fallbackTitle) {
    if (!vectors.length) return { title: fallbackTitle || "2D Curve", yLabel: "Value" };
    if (vectors.length === 1) {
      const full = formatVectorFullName(vectors[0], false);
      const baseOnly = expandSummaryBaseName(vectors[0].split(":")[0]);
      return { title: full, yLabel: baseOnly };
    }
    // Check if all vectors share the same base metric (e.g. WBHP:INJ + WBHP:PROD, or FOPR + FOPRH)
    const bases = [...new Set(vectors.map(v => v.split(":")[0].replace(/H$/i, "")))];
    if (bases.length === 1) {
      const baseName = expandSummaryBaseName(bases[0]);
      return { title: fallbackTitle || baseName, yLabel: baseName };
    }
    const uniqueNames = [...new Set(vectors.map(v => expandSummaryBaseName(v.split(":")[0])))];
    const title = fallbackTitle || uniqueNames.slice(0, 2).join(" & ");
    const yLabel = uniqueNames.length <= 2 ? uniqueNames.join(" / ") : (fallbackTitle || "Value");
    return { title, yLabel };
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

      if (injBhp.length) panels.push({ title: "Injector Bottom-Hole Pressure", yLabel: "Bottom-Hole Pressure", vectors: injBhp });
      if (prodBhp.length) panels.push({ title: "Producer Bottom-Hole Pressure", yLabel: "Bottom-Hole Pressure", vectors: prodBhp });
      if (!injBhp.length && !prodBhp.length && allBhp.length) {
        panels.push({ title: "Field & Well Pressures", yLabel: "Pressure", vectors: allBhp });
      }
      if (oilRates.length) panels.push({ title: "Oil Production Rate", yLabel: "Oil Production Rate", vectors: oilRates });
      if (ratios.length) panels.push({ title: "Water Cut & Producing Gas-Oil Ratio", yLabel: "Water Cut / Gas-Oil Ratio", vectors: ratios });
      if (panels.length < 4 && waterRates.length) panels.push({ title: "Water Production & Injection Rate", yLabel: "Water Rate", vectors: waterRates });
      if (panels.length < 4 && fpr.length) panels.push({ title: "Field Average Pressure", yLabel: "Field Average Pressure", vectors: fpr });
      if (!panels.length) {
        const first = this._allAvailableVectors().slice(0, 4);
        first.forEach(v => {
          const info = this._derivePanelTitleAndYAxis([v]);
          panels.push({ title: info.title, yLabel: info.yLabel, vectors: [v] });
        });
      }
      return panels;
    }

    if (this.preset === "pressures") {
      return [
        { title: "Field Average Pressure", yLabel: "Field Average Pressure", vectors: this._findMatching([/^FPR$/]) },
        { title: "Well Bottom-Hole Pressures", yLabel: "Well Bottom-Hole Pressure", vectors: this._findMatching([/^WBHP:/]).slice(0, 8) }
      ].filter(p => p.vectors.length);
    }

    if (this.preset === "rates") {
      return [
        { title: "Oil Production Rate", yLabel: "Oil Production Rate", vectors: this._findMatching([/^FOPR$/, /^FOPRH$/, /^WOPR:.*PROD/i, /^WOPR:/]).slice(0, 6) },
        { title: "Gas Production & Injection Rate", yLabel: "Gas Rate", vectors: this._findMatching([/^FGPR$/, /^FGPRH$/, /^FGIR$/]).slice(0, 6) },
        { title: "Water Production & Injection Rate", yLabel: "Water Rate", vectors: this._findMatching([/^FWPR$/, /^FWPRH$/, /^FWIR$/, /^FWIRH$/]).slice(0, 6) }
      ].filter(p => p.vectors.length);
    }

    if (this.preset === "ratios") {
      return [
        { title: "Producing Gas-Oil Ratio", yLabel: "Gas-Oil Ratio", vectors: this._findMatching([/^FGOR$/, /^FGORH$/, /^WGOR:.*PROD/i, /^WGOR:/]).slice(0, 6) },
        { title: "Water Cut", yLabel: "Water Cut", vectors: this._findMatching([/^FWCT$/, /^FWCTH$/, /^WWCT:.*PROD/i, /^WWCT:/]).slice(0, 6) }
      ].filter(p => p.vectors.length);
    }

    if (this.preset === "cumulatives") {
      return [
        { title: "Cumulative Oil Production", yLabel: "Cumulative Oil", vectors: this._findMatching([/^FOPT$/, /^FOPTH$/]).slice(0, 4) },
        { title: "Cumulative Gas Production & Injection", yLabel: "Cumulative Gas", vectors: this._findMatching([/^FGPT$/, /^FGIT$/]).slice(0, 4) },
        { title: "Cumulative Water Production & Injection", yLabel: "Cumulative Water", vectors: this._findMatching([/^FWPT$/, /^FWPTH$/, /^FWIT$/, /^FWITH$/]).slice(0, 4) }
      ].filter(p => p.vectors.length);
    }

    // Custom Selection
    const vecs = this.customVectors.length ? this.customVectors : this._allAvailableVectors().slice(0, 2);
    if (this.customLayout === "split" && vecs.length > 1) {
      return vecs.map(v => {
        const info = this._derivePanelTitleAndYAxis([v]);
        return { title: info.title, yLabel: info.yLabel, vectors: [v] };
      });
    }
    if (this.customLayout === "auto" && vecs.length > 1) {
      // Group vectors that share the same physical unit (e.g. FOPR + FOPRH),
      // and automatically split incompatible units horizontally (e.g. FOPR + FPR)
      const groups = new Map();
      for (const v of vecs) {
        const u = this._getVectorUnit(v).toUpperCase() || v.split(":")[0].replace(/H$/i, "");
        if (!groups.has(u)) groups.set(u, []);
        groups.get(u).push(v);
      }
      if (groups.size > 1) {
        return Array.from(groups.values()).map(gVecs => {
          const info = this._derivePanelTitleAndYAxis(gVecs);
          return { title: info.title, yLabel: info.yLabel, vectors: gVecs };
        });
      }
    }
    const info = this._derivePanelTitleAndYAxis(vecs);
    return [{ title: info.title, yLabel: info.yLabel, vectors: vecs }];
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

    // 1 or 2 graphs -> split HORIZONTALLY (stacked top/bottom at full width), NEVER side-by-side!
    if (panels.length === 1) {
      this.container.className = "charts-grid single";
    } else if (panels.length === 2) {
      this.container.className = "charts-grid horizontal";
    } else {
      this.container.className = "charts-grid";
    }

    const W = panels.length <= 2 ? 980 : 540;
    const H = panels.length === 1 ? 430 : (panels.length === 2 ? 315 : 295);

    panels.forEach((panel, pIdx) => {
      const card = document.createElement("div");
      card.className = "chart-card";

      const head = document.createElement("div");
      head.className = "chart-card-head";
      head.innerHTML = `
        <div class="chart-card-title" title="${escapeXml(panel.title)}">${escapeXml(panel.title)}</div>
        <div class="chart-card-actions">
          <button class="btn btn-sm btn-expand" title="Open larger full-screen view">⤢ Enlarge</button>
          <button class="btn btn-sm btn-png" title="Export this graph as high-res PNG">PNG</button>
        </div>
      `;
      card.appendChild(head);

      const svgWrap = document.createElement("div");
      svgWrap.innerHTML = this._buildPanelSvg(panel, W, H, false);
      card.appendChild(svgWrap);
      this.container.appendChild(card);

      const svg = svgWrap.querySelector("svg");
      if (svg) {
        this._attachHoverToSvg(svg, () => this._updateCrosshairsAndReadout());
      }

      head.querySelector(".btn-expand").addEventListener("click", () => this.openModal(panel));
      head.querySelector(".btn-png").addEventListener("click", () => {
        if (svg) this._exportSvgElementToPng(svg, panel.title || `chart_${pIdx + 1}`);
      });
    });

    if (this._modalPanel) {
      this._renderModalChart(this._modalPanel);
    }
  }

  openModal(panel) {
    const modal = document.getElementById("chartModal");
    if (!modal) return;
    this._modalPanel = panel;
    document.getElementById("chartModalTitle").textContent = panel.title;
    modal.style.display = "flex";
    this._renderModalChart(panel);
  }

  closeModal() {
    const modal = document.getElementById("chartModal");
    if (modal) modal.style.display = "none";
    this._modalPanel = null;
  }

  _renderModalChart(panel) {
    const body = document.getElementById("chartModalBody");
    const readout = document.getElementById("chartModalReadout");
    if (!body) return;
    body.innerHTML = this._buildPanelSvg(panel, 1180, 560, true);
    const svg = body.querySelector("svg");
    if (svg) {
      this._attachHoverToSvg(svg, () => {
        this._updateSingleCrosshair(svg);
        if (readout) readout.innerHTML = this._buildReadoutHtml([panel]);
      });
    }
  }

  _attachHoverToSvg(svg, onUpdate) {
    svg.addEventListener("mousemove", e => {
      const rect = svg.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      const padL = parseFloat(svg.dataset.padl || "80");
      const padR = parseFloat(svg.dataset.padr || "20");
      const xSvg = ((e.clientX - rect.left) / rect.width) * vb.width;
      const frac = Math.max(0, Math.min(1, (xSvg - padL) / Math.max(1, vb.width - padL - padR)));
      const minT = parseFloat(svg.dataset.mint || "0");
      const maxT = parseFloat(svg.dataset.maxt || "1");
      this.hoverTime = minT + frac * (maxT - minT);
      onUpdate();
    });
    svg.addEventListener("mouseleave", () => {
      this.hoverTime = null;
      onUpdate();
    });
  }

  _buildPanelSvg(panel, W, H, isModal = false) {
    const padL = isModal ? 92 : 82;
    const padR = 22;
    const padB = isModal ? 54 : 46;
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
        if (!unitLabel && cs.units && cs.units[vKey]) unitLabel = String(cs.units[vKey]).trim();

        const skip0 = (vKey.startsWith("WBHP") || vKey.startsWith("WOPR") || vKey.startsWith("WGOR") || vKey.startsWith("FOPR")) && yRaw.length > 1 && yRaw[0] === 0 && yRaw[1] > 0;
        const start = skip0 ? 1 : 0;

        const pts = [];
        for (let i = start; i < Math.min(tRaw.length, yRaw.length); i++) {
          const xv = tRaw[i] / timeDiv;
          const yv = yRaw[i];
          if (yv === null || yv === undefined || !Number.isFinite(yv)) continue;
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
          const fullName = formatVectorFullName(vKey, false);
          const label = this.caseSummaries.length > 1 ? `${cs.name} · ${fullName}` : `${fullName} (${vKey})`;
          curves.push({ label, color, dash, pts, vKey, caseName: cs.name });
        }
      });
    });

    if (!curves.length) {
      return `<div style="padding:24px;color:var(--muted);text-align:center;">No data for ${escapeXml(panel.title)}</div>`;
    }

    // Wrap legend cleanly onto 1 or 2 rows so full names never clip
    const legendFont = isModal ? 11.5 : 10;
    const charW = isModal ? 6.4 : 5.6;
    const legendRows = [[]];
    let curW = 0;
    const maxLegendW = W - padL - padR;
    for (const c of curves.slice(0, 8)) {
      const itemW = 24 + c.label.length * charW + 14;
      if (curW > 0 && curW + itemW > maxLegendW && legendRows.length < 2) {
        legendRows.push([]);
        curW = 0;
      }
      legendRows[legendRows.length - 1].push({ curve: c, width: itemW });
      curW += itemW;
    }

    const titleY = isModal ? 22 : 18;
    const legendStartY = isModal ? 42 : 34;
    const legendRowH = isModal ? 18 : 15;
    const padT = legendStartY + legendRows.length * legendRowH + 8;
    const pw = W - padL - padR;
    const ph = H - padT - padB;

    if (xmin === xmax) xmax = xmin + 1;
    if (ymin === ymax) ymax = ymin + 1;
    const yPad = (ymax - ymin) * 0.08;
    const yLo = this.logY ? ymin - yPad : (ymin >= 0 ? Math.max(0, ymin - yPad) : ymin - yPad);
    const yHi = ymax + yPad;

    const sx = x => padL + ((x - xmin) / (xmax - xmin)) * pw;
    const sy = yp => padT + ph - ((yp - yLo) / (yHi - yLo)) * ph;
    const fmtY = yp => {
      const v = this.logY ? Math.pow(10, yp) : yp;
      if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + "M";
      if (Math.abs(v) >= 1e3) return Math.round(v).toLocaleString();
      if (Math.abs(v) >= 10) return v.toFixed(1);
      return v.toFixed(2);
    };

    const yAxisTitle = `${panel.yLabel || panel.title}${unitLabel ? ` (${unitLabel})` : ""}${this.logY ? " [log10]" : ""}`;
    const xAxisTitle = this.xUnit === "years" ? "Time (Years)" : "Time (Days)";

    let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" data-maxt="${xmax}" data-mint="${xmin}" data-padl="${padL}" data-padr="${padR}" style="width:100%;height:auto;display:block;cursor:crosshair;font-family:Segoe UI,Arial,sans-serif;">`;

    // Chart title inside SVG (so PNG / SVG exports are completely self-contained!)
    s += `<text x="${padL}" y="${titleY}" fill="var(--text)" font-size="${isModal ? 15 : 13}" font-weight="700">${escapeXml(panel.title)}</text>`;
    if (unitLabel) {
      s += `<text x="${W - padR}" y="${titleY}" text-anchor="end" fill="var(--muted)" font-size="${isModal ? 11.5 : 10.5}">${escapeXml(unitLabel)}${this.logY ? " (log10)" : ""}</text>`;
    }

    // Legend rows with full engineering names
    legendRows.forEach((row, rIdx) => {
      let lx = padL;
      const ly = legendStartY + rIdx * legendRowH;
      for (const item of row) {
        const c = item.curve;
        const dashAttr = c.dash ? ` stroke-dasharray="${c.dash}"` : "";
        s += `<line x1="${lx}" y1="${ly}" x2="${lx + 16}" y2="${ly}" stroke="${c.color}" stroke-width="${isModal ? 2.8 : 2.3}"${dashAttr}/>`;
        s += `<text x="${lx + 21}" y="${ly + 3.5}" fill="var(--muted)" font-size="${legendFont}">${escapeXml(c.label)}</text>`;
        lx += item.width;
      }
    });

    // Plot area border frame
    s += `<rect x="${padL}" y="${padT}" width="${pw}" height="${ph}" fill="none" stroke="var(--border)" stroke-width="1"/>`;

    // Horizontal gridlines & Y ticks
    const yTicks = isModal ? 5 : 4;
    for (let i = 0; i <= yTicks; i++) {
      const yp = yLo + (i / yTicks) * (yHi - yLo);
      const ypx = sy(yp);
      s += `<line x1="${padL}" y1="${ypx.toFixed(1)}" x2="${W - padR}" y2="${ypx.toFixed(1)}" stroke="var(--border)" stroke-opacity="0.7" stroke-width="0.7"/>`;
      s += `<text x="${padL - 8}" y="${(ypx + 3.5).toFixed(1)}" text-anchor="end" fill="var(--muted)" font-size="${isModal ? 11 : 10}">${fmtY(yp)}</text>`;
    }

    // Vertical gridlines & X ticks
    const xTicks = isModal ? 8 : 5;
    for (let i = 0; i <= xTicks; i++) {
      const xv = xmin + (i / xTicks) * (xmax - xmin);
      const xpx = sx(xv);
      s += `<line x1="${xpx.toFixed(1)}" y1="${padT}" x2="${xpx.toFixed(1)}" y2="${padT + ph}" stroke="var(--border)" stroke-opacity="0.55" stroke-width="0.6"/>`;
      s += `<text x="${xpx.toFixed(1)}" y="${(padT + ph + 16).toFixed(1)}" text-anchor="middle" fill="var(--muted)" font-size="${isModal ? 11 : 10}">${this.xUnit === "years" ? xv.toFixed(1) : Math.round(xv)}</text>`;
    }

    // Explicit X-Axis Title
    s += `<text x="${(padL + pw / 2).toFixed(1)}" y="${H - (isModal ? 12 : 9)}" text-anchor="middle" fill="var(--text)" font-size="${isModal ? 12.5 : 11}" font-weight="600">${escapeXml(xAxisTitle)}</text>`;

    // Explicit Rotated Y-Axis Title
    const yTitleX = isModal ? 18 : 15;
    const yTitleY = padT + ph / 2;
    s += `<text x="${yTitleX}" y="${yTitleY.toFixed(1)}" text-anchor="middle" fill="var(--text)" font-size="${isModal ? 12 : 10.5}" font-weight="600" transform="rotate(-90 ${yTitleX} ${yTitleY.toFixed(1)})">${escapeXml(yAxisTitle)}</text>`;

    // Data Polylines
    for (const c of curves) {
      const ptsStr = c.pts.map(p => `${sx(p[0]).toFixed(1)},${sy(p[2]).toFixed(1)}`).join(" ");
      const dashAttr = c.dash ? ` stroke-dasharray="${c.dash}"` : "";
      s += `<polyline fill="none" stroke="${c.color}" stroke-width="${isModal ? 2.5 : 2.1}"${dashAttr} points="${ptsStr}"/>`;
    }

    // Dynamic crosshair placeholder
    s += `<line class="xhair" x1="-10" y1="${padT}" x2="-10" y2="${padT + ph}" stroke="var(--text)" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3,3" style="display:none"/>`;
    s += `</svg>`;
    return s;
  }

  _updateSingleCrosshair(svg) {
    const l = svg.querySelector(".xhair");
    if (!l) return;
    if (this.hoverTime === null) {
      l.style.display = "none";
      return;
    }
    const xmin = parseFloat(svg.dataset.mint || "0");
    const xmax = parseFloat(svg.dataset.maxt || "1");
    const padL = parseFloat(svg.dataset.padl || "82");
    const padR = parseFloat(svg.dataset.padr || "22");
    const vb = svg.viewBox.baseVal;
    const frac = Math.max(0, Math.min(1, (this.hoverTime - xmin) / Math.max(1e-9, xmax - xmin)));
    const xpx = padL + frac * (vb.width - padL - padR);
    l.setAttribute("x1", xpx.toFixed(1));
    l.setAttribute("x2", xpx.toFixed(1));
    l.style.display = "block";
  }

  _buildReadoutHtml(panels) {
    if (this.hoverTime === null) {
      return "Hover any 2D curve to inspect exact values across all overlaid cases.";
    }
    const timeDiv = this.xUnit === "years" ? 365.0 : 1.0;
    const tTarget = this.hoverTime;
    const chips = [`<b>${this.xUnit === "years" ? `Year ${tTarget.toFixed(2)}` : `Day ${Math.round(tTarget)}`}</b>`];
    const shownVectors = new Set();
    for (const p of panels) p.vectors.forEach(v => shownVectors.add(v));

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
        const full = formatVectorFullName(vk, false);
        const lbl = this.caseSummaries.length > 1 ? `${cs.name} · ${full}` : full;
        chips.push(`<span>${escapeXml(lbl)}: <b style="color:var(--text)">${f}</b></span>`);
      }
    }
    return chips.slice(0, 8).join(" &nbsp;|&nbsp; ");
  }

  _updateCrosshairsAndReadout() {
    const svgs = this.container.querySelectorAll("svg");
    svgs.forEach(svg => this._updateSingleCrosshair(svg));
    this.readoutEl.innerHTML = this._buildReadoutHtml(this._lastPanels);
  }

  // Resolve CSS custom properties into explicit colors so exported SVG / PNG looks identical in any viewer
  _serializeThemedSvg(svgEl) {
    const cs = getComputedStyle(document.body);
    const bgCol = cs.getPropertyValue("--card").trim() || "#111827";
    const textCol = cs.getPropertyValue("--text").trim() || "#e2e8f0";
    const mutedCol = cs.getPropertyValue("--muted").trim() || "#94a3b8";
    const borderCol = cs.getPropertyValue("--border").trim() || "#1e293b";

    const clone = svgEl.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const vb = svgEl.viewBox.baseVal;
    const W = vb.width || 980;
    const H = vb.height || 400;
    clone.setAttribute("width", String(W));
    clone.setAttribute("height", String(H));

    // Hide crosshair in static export
    const xh = clone.querySelector(".xhair");
    if (xh) xh.remove();

    // Insert solid themed background rect as first child
    const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    bgRect.setAttribute("x", "0");
    bgRect.setAttribute("y", "0");
    bgRect.setAttribute("width", String(W));
    bgRect.setAttribute("height", String(H));
    bgRect.setAttribute("fill", bgCol);
    clone.insertBefore(bgRect, clone.firstChild);

    let markup = clone.outerHTML;
    markup = markup
      .replace(/var\(--text\)/g, textCol)
      .replace(/var\(--muted\)/g, mutedCol)
      .replace(/var\(--border\)/g, borderCol)
      .replace(/var\(--card\)/g, bgCol);
    return { markup, W, H, bgCol };
  }

  _slug(name) {
    return String(name || "resviz_chart").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 48) || "resviz_chart";
  }

  _exportSvgElementToSvg(svgEl, title) {
    const { markup } = this._serializeThemedSvg(svgEl);
    const blob = new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${this._slug(title)}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  _exportSvgElementToPng(svgEl, title) {
    const { markup, W, H, bgCol } = this._serializeThemedSvg(svgEl);
    const scale = 2; // Crisp 2x high-resolution PNG
    const svgBlob = new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(W * scale);
      canvas.height = Math.round(H * scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = bgCol;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, W, H);
      URL.revokeObjectURL(url);
      canvas.toBlob(pngBlob => {
        if (!pngBlob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(pngBlob);
        a.download = `${this._slug(title)}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      }, "image/png");
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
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
    const title = this._lastPanels[0] ? this._lastPanels[0].title : "resviz_2d_chart";
    this._exportSvgElementToSvg(svg, title);
  }

  exportPng() {
    const svgs = Array.from(this.container.querySelectorAll("svg"));
    if (!svgs.length) return;
    if (svgs.length === 1) {
      this._exportSvgElementToPng(svgs[0], this._lastPanels[0] ? this._lastPanels[0].title : "resviz_2d_chart");
      return;
    }
    // Composite all visible charts cleanly into one high-res stacked PNG
    const scale = 2;
    const serialized = svgs.map(el => this._serializeThemedSvg(el));
    const maxW = Math.max(...serialized.map(s => s.W));
    const gap = 14;
    const totalH = serialized.reduce((acc, s) => acc + s.H, 0) + gap * (serialized.length - 1);
    const bgCol = serialized[0].bgCol;

    Promise.all(serialized.map(item => new Promise((resolve, reject) => {
      const blob = new Blob([item.markup], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve({ img, W: item.W, H: item.H }); };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    }))).then(loaded => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(maxW * scale);
      canvas.height = Math.round(totalH * scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = bgCol;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      let y = 0;
      for (const item of loaded) {
        ctx.drawImage(item.img, (maxW - item.W) * 0.5, y, item.W, item.H);
        y += item.H + gap;
      }
      canvas.toBlob(pngBlob => {
        if (!pngBlob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(pngBlob);
        a.download = `resviz_${this.preset}_charts.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      }, "image/png");
    }).catch(() => {});
  }
}

window.CurvesStudio2D = CurvesStudio2D;
window.formatVectorFullName = formatVectorFullName;
