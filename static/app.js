/**
 * ResViz Hybrid Dashboard Controller
 *
 * Automatically detects runtime environment:
 *  - Backend Mode (local `python app.py`): Uses /api/* REST endpoints + local folder path loading.
 *  - Static / Cloud Mode (Hugging Face Static Space / GitHub Pages): Runs 100% in the browser using
 *    ClientEclParser (zero server needed, preloads bundled ./sample_data/ cases, private local file parsing).
 */

const BUNDLED_STATIC_CASES = [
  {
    id: "SPE1CASE1_default",
    name: "SPE1CASE1",
    eager: true,
    files: [
      "./sample_data/SPE1CASE1/SPE1CASE1.EGRID",
      "./sample_data/SPE1CASE1/SPE1CASE1.INIT",
      "./sample_data/SPE1CASE1/SPE1CASE1.UNRST",
      "./sample_data/SPE1CASE1/SPE1CASE1.SMSPEC",
      "./sample_data/SPE1CASE1/SPE1CASE1.UNSMRY",
      "./sample_data/SPE1CASE1/SPE1CASE1.PRT",
      "./sample_data/SPE1CASE1/SPE1CASE1.MSG",
      "./sample_data/SPE1CASE1/SPE1CASE1.DATA",
      "./sample_data/SPE1CASE1/SPE1_SCHEDULE.INC"
    ]
  },
  {
    id: "ALWYN_CASE16_default",
    name: "ALWYN_CASE16",
    eager: false, // Streamed right after SPE1CASE1 renders so initial page load is instant
    files: [
      "./sample_data/ALWYN_Case16_E100.DATA/ALWYN_CASE16.EGRID",
      "./sample_data/ALWYN_Case16_E100.DATA/ALWYN_CASE16.INIT",
      "./sample_data/ALWYN_Case16_E100.DATA/ALWYN_CASE16.UNRST",
      "./sample_data/ALWYN_Case16_E100.DATA/ALWYN_CASE16.SMSPEC",
      "./sample_data/ALWYN_Case16_E100.DATA/ALWYN_CASE16.UNSMRY",
      "./sample_data/ALWYN_Case16_E100.DATA/ALWYN_CASE16.MSG"
    ]
  }
];

const state = {
  staticMode: false,
  localCases: {},       // case_id -> parsed object from ClientEclParser (static mode)
  cases: [],
  activeCaseId: null,
  selected2DCaseIds: new Set(),
  caseViewStates: {},   // case_id -> saved 3D view configuration (preserved across case switches until removed)
  summaryCache: {},
  currentGrid: null,
  currentProp: null,
  currentPropName: null,
  currentStep: 0,
  playTimer: null,
};

let viewer3d = null;
let studio2d = null;

async function apiJson(url, opts = {}) {
  const resp = await fetch(url, opts);
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}

function setStatus(msg, cls = "") {
  const el = document.getElementById("importStatus");
  el.textContent = msg;
  el.className = `status-toast ${cls}`;
}

function getActiveCase() {
  return state.cases.find(c => c.case_id === state.activeCaseId) || null;
}

// =========================================================================
// Mode Detection & Bundled Sample Preloading (for HF Static Space / GitHub Pages)
// =========================================================================

async function _preloadBundledCase(b) {
  try {
    const items = [];
    for (const url of b.files) {
      const resp = await fetch(url);
      if (resp.ok) {
        items.push({ name: url.split("/").pop(), buffer: await resp.arrayBuffer() });
      }
    }
    if (items.length) {
      const parsed = window.ClientEclParser.parseCaseFiles(b.id, b.name, items, "Bundled Sample");
      if (parsed.meta.has_3d || parsed.meta.has_2d) {
        state.localCases[b.id] = parsed;
        return true;
      }
    }
  } catch (ex) {
    console.warn("Could not preload sample", b.name, ex);
  }
  return false;
}

async function detectRuntimeMode() {
  try {
    const r = await fetch("/api/health", { cache: "no-store" });
    if (r.ok) {
      const j = await r.json();
      if (j && j.status === "ok") {
        state.staticMode = false;
        setStatus("Connected to local Python backend.", "ok");
        return;
      }
    }
  } catch (_) {}

  // No Python server -> seamless 100% browser Static Mode!
  state.staticMode = true;
  const folderBox = document.getElementById("localFolderBox");
  if (folderBox) folderBox.style.display = "none";

  if (window.location.protocol === "file:") {
    setStatus("Opened via file:// — drop your own simulation files/folder, or run 'python3 app.py' to preload sample_data.", "ok");
    return;
  }

  setStatus("Client-Side Static Mode — loading SPE1CASE1...", "ok");

  // Load lightweight SPE1CASE1 first so the 3D/2D app becomes interactive immediately
  for (const b of BUNDLED_STATIC_CASES.filter(x => x.eager)) {
    await _preloadBundledCase(b);
  }
}

async function preloadDeferredStaticCases() {
  if (!state.staticMode || window.location.protocol === "file:") return;
  for (const b of BUNDLED_STATIC_CASES.filter(x => !x.eager)) {
    setStatus(`Loading bundled Corner-Point case ${b.name}...`);
    const ok = await _preloadBundledCase(b);
    if (ok) {
      state.selected2DCaseIds.add(b.id);
      await refreshCases(b.id);
      setStatus(`Ready — loaded SPE1CASE1 & ${b.name} (100% client-side).`, "ok");
    }
  }
}

// =========================================================================
// Unified Data Access Layer (Backend API OR Local Browser Memory)
// =========================================================================

async function fetchCasesList() {
  const localMetas = Object.values(state.localCases).map(x => x.meta);
  if (state.staticMode) return localMetas;
  const data = await apiJson("/api/cases");
  return [...(data.cases || []), ...localMetas];
}

async function fetchGrid(caseId) {
  if (state.localCases[caseId]) return state.localCases[caseId].gridPayload || null;
  if (state.staticMode) return null;
  const grid = await apiJson(`/api/case/${encodeURIComponent(caseId)}/grid`);
  if (grid && grid.is_corner_point) {
    try {
      const resp = await fetch(`/api/case/${encodeURIComponent(caseId)}/cpg`, { cache: "no-store" });
      if (resp.ok) {
        const ab = await resp.arrayBuffer();
        const dv = new DataView(ab);
        const cLen = dv.getUint32(0, true);
        const zLen = dv.getUint32(4, true);
        grid.coord = new Float32Array(ab, 8, cLen);
        grid.zcorn = new Float32Array(ab, 8 + cLen * 4, zLen);
      }
    } catch (ex) {
      console.warn("Could not load binary CPG arrays:", ex);
    }
  }
  return grid;
}

async function fetchProperty(caseId, propName, kind, stepIdx) {
  if (state.localCases[caseId]) {
    const lc = state.localCases[caseId];
    let vals = null, time_days = null, gmin = Infinity, gmax = -Infinity;
    if ((kind === "static" || kind === "auto") && lc.staticProps[propName]) {
      vals = lc.staticProps[propName];
      for (let i = 0; i < vals.length; i++) {
        const v = vals[i];
        if (v != null && Number.isFinite(v)) { if (v < gmin) gmin = v; if (v > gmax) gmax = v; }
      }
    } else if (lc.dynamicSteps.length) {
      const s = lc.dynamicSteps[Math.max(0, Math.min(stepIdx, lc.dynamicSteps.length - 1))];
      vals = s.props[propName] || null;
      time_days = s.time_days;
      for (const st of lc.dynamicSteps) {
        const arr = st.props[propName];
        if (arr) for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (v != null && Number.isFinite(v)) { if (v < gmin) gmin = v; if (v > gmax) gmax = v; }
        }
      }
    }
    if (!vals) throw new Error(`Property ${propName} not found`);
    let smin = Infinity, smax = -Infinity, sum = 0, cnt = 0;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v != null && Number.isFinite(v)) { if (v < smin) smin = v; if (v > smax) smax = v; sum += v; cnt++; }
    }
    if (!cnt) { smin = 0; smax = 1; gmin = 0; gmax = 1; }
    return {
      name: propName, step: stepIdx, time_days,
      min: Math.round(smin * 1e4) / 1e4, max: Math.round(smax * 1e4) / 1e4,
      mean: Math.round((sum / Math.max(1, cnt)) * 1e4) / 1e4,
      global_min: Math.round(gmin * 1e4) / 1e4, global_max: Math.round(gmax * 1e4) / 1e4,
      values: vals
    };
  }
  return await apiJson(
    `/api/case/${encodeURIComponent(caseId)}/prop?name=${encodeURIComponent(propName)}&kind=${kind}&step=${stepIdx}`
  );
}

async function fetchSummary(caseId) {
  if (state.localCases[caseId]) return state.localCases[caseId].summaryPayload || null;
  if (state.staticMode) return null;
  return await apiJson(`/api/case/${encodeURIComponent(caseId)}/summary`);
}

async function fetchLogs(caseId) {
  if (state.localCases[caseId]) return { logs: state.localCases[caseId].logs || {} };
  if (state.staticMode) return { logs: {} };
  return await apiJson(`/api/case/${encodeURIComponent(caseId)}/logs`);
}

async function deleteCase(caseId) {
  if (state.localCases[caseId]) {
    delete state.localCases[caseId];
    return;
  }
  if (state.staticMode) return;
  await apiJson(`/api/case/${encodeURIComponent(caseId)}`, { method: "DELETE" });
}

// =========================================================================
// Sidebar Case List & Selection
// =========================================================================

function saveCurrent3DViewState() {
  const cid = state.activeCaseId;
  if (!cid || !viewer3d || !state.currentGrid) return;
  const propSel = document.getElementById("propSelect");
  state.caseViewStates[cid] = {
    propVal: propSel ? propSel.value : "",
    currentStep: state.currentStep,
    colormap: viewer3d.colormap,
    invertColors: viewer3d.invertColors,
    renderMode: viewer3d.renderMode,
    yaw: viewer3d.yaw,
    pitch: viewer3d.pitch,
    zoom: viewer3d.zoom,
    panX: viewer3d.panX,
    panY: viewer3d.panY,
    zExag: viewer3d.zExag,
    explodePct: viewer3d.explodePct,
    iMax: viewer3d.iMax,
    jMax: viewer3d.jMax,
    kFilter: viewer3d.kFilter,
    cutMinPct: viewer3d.cutMinPct,
    wireframe: viewer3d.wireframe,
    showWells: viewer3d.showWells,
    lockGlobalScale: viewer3d.lockGlobalScale
  };
  renderCaseList();
}

function syncSwapColorButtons() {
  const inv = !!(viewer3d && viewer3d.invertColors);
  const b1 = document.getElementById("btnSwapColors");
  const b2 = document.getElementById("btnSwapColorsBar");
  if (b1) b1.classList.toggle("btn-primary", inv);
  if (b2) b2.classList.toggle("active", inv);
}

function toggleSwapColors() {
  if (!viewer3d) return;
  viewer3d.invertColors = !viewer3d.invertColors;
  syncSwapColorButtons();
  viewer3d.drawColorbar();
  viewer3d.render();
  saveCurrent3DViewState();
}

function renderCaseList() {
  document.getElementById("caseCount").textContent = String(state.cases.length);
  const container = document.getElementById("caseList");
  container.innerHTML = "";

  for (const c of state.cases) {
    const isActive3D = c.case_id === state.activeCaseId;
    const item = document.createElement("div");
    item.className = `case-item${isActive3D ? " active" : ""}`;

    const checked = state.selected2DCaseIds.has(c.case_id) ? "checked" : "";
    const badges = [
      c.has_3d ? `<span class="badge">3D ${c.grid.nx}×${c.grid.ny}×${c.grid.nz}</span>` : "",
      c.has_2d ? `<span class="badge badge-2d">2D (${c.summary_count})</span>` : ""
    ].join("");

    const saved = state.caseViewStates[c.case_id];
    let savedLine = "";
    if (c.has_3d && saved && saved.propVal) {
      const pName = saved.propVal.split(":")[1] || saved.propVal;
      const isDyn = saved.propVal.startsWith("dynamic:");
      const stepTxt = isDyn ? ` · Step ${saved.currentStep}` : "";
      const invTxt = saved.invertColors ? " ⇅" : "";
      const kTxt = saved.kFilter > 0 ? ` · K=${saved.kFilter}` : "";
      savedLine = `<div class="case-saved-3d" title="Saved 3D visualization state">3D: ${pName}${stepTxt} · ${saved.colormap}${invTxt}${kTxt}</div>`;
    } else if (c.has_3d && isActive3D && state.currentPropName) {
      savedLine = `<div class="case-saved-3d">3D: ${state.currentPropName}</div>`;
    }

    item.innerHTML = `
      <div class="row-between" style="gap:4px;">
        <div class="row" style="flex:1;min-width:0;gap:5px;">
          <span class="case-3d-pill${isActive3D ? " active" : ""}" title="${isActive3D ? "Currently displayed in 3D view" : "Click to show in 3D view"}">${isActive3D ? "● 3D" : "○ 3D"}</span>
          <label class="row" style="cursor:pointer;gap:4px;font-size:10.5px;color:var(--muted);" onclick="event.stopPropagation()" title="Include in 2D curves overlay">
            <input type="checkbox" class="case-2d-chk" data-id="${c.case_id}" ${checked} />2D
          </label>
          <span class="case-name" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${c.name}</span>
        </div>
        <button class="btn btn-sm case-del-btn" data-id="${c.case_id}" title="Remove case" style="padding:1px 6px;">×</button>
      </div>
      <div style="margin-top:4px;">${badges}</div>
      <div class="case-meta">${c.unit_system} · ${(c.wells_3d || []).length} wells · ${c.timesteps.length} steps</div>
      ${savedLine}
    `;

    item.addEventListener("click", () => selectActiveCase(c.case_id));
    item.querySelector(".case-2d-chk").addEventListener("change", async e => {
      if (e.target.checked) state.selected2DCaseIds.add(c.case_id);
      else state.selected2DCaseIds.delete(c.case_id);
      await refresh2DStudio();
    });
    item.querySelector(".case-del-btn").addEventListener("click", async e => {
      e.stopPropagation();
      await deleteCase(c.case_id);
      state.selected2DCaseIds.delete(c.case_id);
      delete state.summaryCache[c.case_id];
      delete state.caseViewStates[c.case_id];
      if (state.activeCaseId === c.case_id) state.activeCaseId = null;
      await refreshCases();
    });

    container.appendChild(item);
  }
}

async function refreshCases(autoSelectId = null) {
  state.cases = await fetchCasesList();

  if (state.selected2DCaseIds.size === 0 && state.cases.length > 0) {
    state.cases.slice(0, 2).forEach(c => {
      if (c.has_2d) state.selected2DCaseIds.add(c.case_id);
    });
  }

  let nextActive = state.activeCaseId;
  if (autoSelectId && state.cases.some(c => c.case_id === autoSelectId)) {
    nextActive = autoSelectId;
  } else if (!state.cases.some(c => c.case_id === nextActive)) {
    nextActive = state.cases.length ? state.cases[0].case_id : null;
  }

  if (nextActive) {
    await selectActiveCase(nextActive);
  } else {
    state.activeCaseId = null;
    renderCaseList();
  }
  await refresh2DStudio();
}

async function selectActiveCase(caseId) {
  stopAnimation();
  // Save outgoing case's exact 3D view state before switching
  if (state.activeCaseId && state.activeCaseId !== caseId && state.currentGrid) {
    saveCurrent3DViewState();
  }

  state.activeCaseId = caseId;
  renderCaseList();

  const c = getActiveCase();
  const banner = document.getElementById("activeCaseBanner");
  if (!c) {
    banner.textContent = "No case selected";
    return;
  }
  banner.textContent = `Active 3D: ${c.name} (${c.source_format} | ${c.unit_system})`;

  const propSel = document.getElementById("propSelect");
  propSel.innerHTML = "";
  if (c.dynamic_properties.length) {
    const og = document.createElement("optgroup");
    og.label = "Dynamic Properties (Restart)";
    for (const p of c.dynamic_properties) {
      const opt = document.createElement("option");
      opt.value = `dynamic:${p}`;
      opt.textContent = p;
      og.appendChild(opt);
    }
    propSel.appendChild(og);
  }
  if (c.static_properties.length) {
    const og = document.createElement("optgroup");
    og.label = "Static Properties (Init)";
    for (const p of c.static_properties) {
      const opt = document.createElement("option");
      opt.value = `static:${p}`;
      opt.textContent = p;
      og.appendChild(opt);
    }
    propSel.appendChild(og);
  }

  const saved = state.caseViewStates[caseId] || null;
  if (saved && saved.propVal && Array.from(propSel.options).some(o => o.value === saved.propVal)) {
    propSel.value = saved.propVal;
  } else {
    const preferred = [
      "dynamic:SGAS", "dynamic:SWAT", "dynamic:PRESSURE",
      "static:PORO", "static:PERMX", "static:DEPTH", "static:DZ"
    ];
    for (const pref of preferred) {
      if (Array.from(propSel.options).some(o => o.value === pref)) {
        propSel.value = pref;
        break;
      }
    }
  }

  const stepSlider = document.getElementById("stepSlider");
  const maxStep = Math.max(0, c.timesteps.length - 1);
  stepSlider.max = String(maxStep);
  if (saved && typeof saved.currentStep === "number") {
    state.currentStep = Math.max(0, Math.min(maxStep, saved.currentStep));
  } else {
    state.currentStep = maxStep > 0 ? Math.min(maxStep, Math.ceil(maxStep * 0.6)) : 0;
  }
  stepSlider.value = String(state.currentStep);

  if (c.has_3d) {
    state.currentProp = null;
    const grid = await fetchGrid(c.case_id);
    state.currentGrid = grid;
    viewer3d.setGrid(grid);

    const slI = document.getElementById("slIMax");
    const slJ = document.getElementById("slJMax");
    const slK = document.getElementById("slKFilter");
    const slZ = document.getElementById("slZExag");
    const slExp = document.getElementById("slExplode");
    const slCut = document.getElementById("slCutMin");

    slI.max = String(grid.nx);
    slJ.max = String(grid.ny);
    slK.max = String(grid.nz);

    if (saved) {
      // Restore full saved 3D visualization state for this case!
      viewer3d.colormap = saved.colormap || "turbo";
      viewer3d.invertColors = !!saved.invertColors;
      viewer3d.renderMode = saved.renderMode || "3d";
      viewer3d.yaw = saved.yaw;
      viewer3d.pitch = saved.pitch;
      viewer3d.zoom = saved.zoom;
      viewer3d.panX = saved.panX;
      viewer3d.panY = saved.panY;
      viewer3d.zExag = saved.zExag;
      viewer3d.explodePct = saved.explodePct;
      viewer3d.iMax = Math.min(grid.nx, saved.iMax || grid.nx);
      viewer3d.jMax = Math.min(grid.ny, saved.jMax || grid.ny);
      viewer3d.kFilter = Math.min(grid.nz, saved.kFilter || 0);
      viewer3d.cutMinPct = saved.cutMinPct || 0;
      viewer3d.wireframe = saved.wireframe !== undefined ? saved.wireframe : true;
      viewer3d.showWells = saved.showWells !== undefined ? saved.showWells : true;
      viewer3d.lockGlobalScale = saved.lockGlobalScale !== undefined ? saved.lockGlobalScale : true;
    } else {
      const dxSpan = Math.max(1, grid.bounds.xmax - grid.bounds.xmin);
      const dzSpan = Math.max(1, grid.bounds.zmax - grid.bounds.zmin);
      viewer3d.zExag = Math.max(2, Math.min(40, Math.round((dxSpan / dzSpan) * 0.25)));
      viewer3d.explodePct = 0;
      viewer3d.iMax = grid.nx;
      viewer3d.jMax = grid.ny;
      viewer3d.kFilter = 0;
      viewer3d.cutMinPct = 0;
      viewer3d.invertColors = false;
    }

    // Sync all 3D toolbar & slider DOM elements to viewer3d state
    document.getElementById("cmapSelect").value = viewer3d.colormap;
    document.getElementById("renderModeSelect").value = viewer3d.renderMode;
    document.getElementById("chkWireframe").checked = viewer3d.wireframe;
    document.getElementById("chkShowWells").checked = viewer3d.showWells;
    document.getElementById("chkGlobalScale").checked = viewer3d.lockGlobalScale;
    syncSwapColorButtons();

    slI.value = String(viewer3d.iMax);
    slJ.value = String(viewer3d.jMax);
    slK.value = String(viewer3d.kFilter);
    slZ.value = String(viewer3d.zExag);
    slExp.value = String(viewer3d.explodePct);
    slCut.value = String(viewer3d.cutMinPct);
    document.getElementById("lblIMax").textContent = String(viewer3d.iMax);
    document.getElementById("lblJMax").textContent = String(viewer3d.jMax);
    document.getElementById("lblKFilter").textContent = viewer3d.kFilter === 0 ? "All" : `K=${viewer3d.kFilter}`;
    document.getElementById("lblZExag").textContent = `${viewer3d.zExag}x`;
    document.getElementById("lblExplode").textContent = `${viewer3d.explodePct}%`;
    document.getElementById("lblCutMin").textContent = `${viewer3d.cutMinPct}%`;

    const wellBox = document.getElementById("wellList3d");
    if (grid.wells && grid.wells.length) {
      wellBox.innerHTML = grid.wells.map(w => {
        const isInj = w.well_type === "INJE";
        const col = isInj ? "#38bdf8" : "#f97316";
        const ks = (w.completions || []).map(cm => cm.k + 1);
        const kRange = ks.length ? (ks.length === 1 ? `K=${ks[0]}` : `K=${Math.min(...ks)}..${Math.max(...ks)}`) : "—";
        return `<div><span style="color:${col};font-weight:700;">${isInj ? "▲" : "●"} ${w.name}</span> (${isInj ? w.fluid + " INJ" : "PROD"}) @ (${w.head_i + 1},${w.head_j + 1}) · ${kRange}</div>`;
      }).join("");
    } else {
      wellBox.textContent = "No 3D well trajectories detected (include .UNRST with ZWEL/IWEL/ICON or .DATA deck).";
    }

    await load3DProperty();
    saveCurrent3DViewState();
  } else {
    state.currentGrid = null;
    viewer3d.grid = null;
    viewer3d.render();
  }

  await loadLogsForActiveCase();
}

async function load3DProperty() {
  const c = getActiveCase();
  if (!c || !c.has_3d) return;
  const selVal = document.getElementById("propSelect").value;
  if (!selVal) return;
  const [kind, propName] = selVal.split(":");
  state.currentPropName = propName;

  const data = await fetchProperty(c.case_id, propName, kind, state.currentStep);
  state.currentProp = data;
  viewer3d.setProperty(data);

  const stepLbl = document.getElementById("stepLabel");
  if (kind === "static" || data.time_days === null) {
    stepLbl.textContent = "Static (.INIT)";
  } else {
    const yrs = (data.time_days / 365).toFixed(2);
    stepLbl.textContent = `Step ${state.currentStep} (${yrs}y / ${Math.round(data.time_days)}d)`;
  }

  document.getElementById("propStats").innerHTML = `
    Property : <b>${data.name}</b><br/>
    Step Min : ${data.min.toLocaleString()}<br/>
    Step Mean: ${data.mean.toLocaleString()}<br/>
    Step Max : ${data.max.toLocaleString()}<br/>
    All-Step : [${data.global_min.toLocaleString()} .. ${data.global_max.toLocaleString()}]
  `;

  if (viewer3d.selectedCellIdx !== null) updateCellInspector(viewer3d.selectedCellIdx);
}

function updateCellInspector(cellIdx) {
  const g = state.currentGrid;
  const p = state.currentProp;
  if (!g || !p) return;
  const i = (cellIdx % g.nx) + 1;
  const j = (Math.floor(cellIdx / g.nx) % g.ny) + 1;
  const k = Math.floor(cellIdx / (g.nx * g.ny)) + 1;
  const flat = g.centers && g.centers.length === g.nx * g.ny * g.nz * 3 && typeof g.centers[0] === "number";
  const cen = flat ? [g.centers[cellIdx * 3], g.centers[cellIdx * 3 + 1], g.centers[cellIdx * 3 + 2]] : g.centers[cellIdx];
  const sz = flat ? [g.sizes[cellIdx * 3], g.sizes[cellIdx * 3 + 1], g.sizes[cellIdx * 3 + 2]] : g.sizes[cellIdx];
  const val = p.values[cellIdx];
  document.getElementById("cellInspector").innerHTML = `
    Cell (I,J,K): <b>(${i}, ${j}, ${k})</b> [idx=${cellIdx}]<br/>
    Center X,Y,Z: ${cen[0].toFixed(1)}, ${cen[1].toFixed(1)}, ${cen[2].toFixed(1)}<br/>
    Size dX,dY,dZ: ${sz[0].toFixed(1)} × ${sz[1].toFixed(1)} × ${sz[2].toFixed(1)}<br/>
    <b>${p.name}</b> = <b>${val !== null && val !== undefined && Number.isFinite(val) ? val.toLocaleString() : "N/A"}</b>
  `;
}

// =========================================================================
// 2D Curves Studio Sync
// =========================================================================

async function refresh2DStudio() {
  const summaries = [];
  for (const cid of state.selected2DCaseIds) {
    const c = state.cases.find(x => x.case_id === cid);
    if (!c || !c.has_2d) continue;
    if (!state.summaryCache[cid]) {
      const s = await fetchSummary(cid);
      if (s) state.summaryCache[cid] = s;
    }
    if (state.summaryCache[cid]) summaries.push(state.summaryCache[cid]);
  }
  studio2d.setData(summaries);
  renderVectorPicker(summaries);
}

function _populateVectorContainer(container, entries, totalCount, placeholderHint) {
  const MAX_RENDER = 120;
  const shown = entries.slice(0, MAX_RENDER);
  container.innerHTML = "";

  if (!shown.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "font-size:11px;color:var(--muted);padding:8px 4px;";
    empty.textContent = "No matching vectors.";
    container.appendChild(empty);
    return;
  }

  if (totalCount > MAX_RENDER) {
    const info = document.createElement("div");
    info.style.cssText = "font-size:10px;color:var(--muted);padding:3px 4px 5px;border-bottom:1px solid var(--border);margin-bottom:3px;";
    info.textContent = `Showing ${MAX_RENDER} of ${totalCount.toLocaleString()} — ${placeholderHint}`;
    container.appendChild(info);
  }

  const frag = document.createDocumentFragment();
  for (const [k, unit] of shown) {
    const row = document.createElement("label");
    row.className = "vec-item";
    const checked = studio2d.customVectors.includes(k) ? "checked" : "";
    // Keep compact abbreviations (FOPR, WBHP:PROD) in the search list as requested
    row.innerHTML = `
      <span><input type="checkbox" value="${k}" ${checked}/>${k}</span>
      <span style="font-size:10px;color:var(--muted);">${unit}</span>
    `;
    row.querySelector("input").addEventListener("change", e => {
      if (e.target.checked) {
        if (!studio2d.customVectors.includes(k)) studio2d.customVectors.push(k);
      } else {
        studio2d.customVectors = studio2d.customVectors.filter(x => x !== k);
      }
      if (studio2d.preset !== "custom") {
        studio2d.preset = "custom";
        highlightPresetBtn("custom");
      }
      studio2d.render();
    });
    frag.appendChild(row);
  }
  container.appendChild(frag);
}

function renderVectorPicker(summaries) {
  const fieldFilter = (document.getElementById("fieldVecSearch")?.value || "").trim().toUpperCase();
  const wellFilter = (document.getElementById("wellVecSearch")?.value || "").trim().toUpperCase();
  const wellSel = document.getElementById("wellFilterSelect");
  const prevSelectedWell = wellSel ? wellSel.value : "";

  const fieldMap = new Map();
  const wellMap = new Map();
  const wellNames = new Set();
  let otherCount = 0;

  for (const s of summaries) {
    for (const k of Object.keys(s.vectors || {})) {
      if (k === "TIME") continue;
      const unit = (s.units && s.units[k]) || "";
      const colonIdx = k.indexOf(":");
      const base = colonIdx >= 0 ? k.slice(0, colonIdx) : k;
      const entity = colonIdx >= 0 ? k.slice(colonIdx + 1) : "";

      // Separate Well vectors (W* or well-named colon vectors) vs Field vectors (F* / global)
      if (base.startsWith("W") && entity) {
        wellNames.add(entity);
        if (!wellMap.has(k)) wellMap.set(k, { unit, well: entity });
      } else if (base.startsWith("F") || (!entity && !base.startsWith("R") && !base.startsWith("B") && !base.startsWith("C"))) {
        if (!fieldMap.has(k)) fieldMap.set(k, unit);
      } else {
        // Group / Region / Block vectors also searchable in Field panel if explicitly filtered, or counted cleanly
        otherCount++;
        if (fieldFilter && k.toUpperCase().includes(fieldFilter) && !fieldMap.has(k)) {
          fieldMap.set(k, unit);
        }
      }
    }
  }

  // Update Well selector dropdown preserving user's choice
  if (wellSel) {
    const sortedWells = Array.from(wellNames).sort();
    wellSel.innerHTML = `<option value="">All Wells (${sortedWells.length})</option>` +
      sortedWells.map(w => `<option value="${w}">${w}</option>`).join("");
    if (prevSelectedWell && wellNames.has(prevSelectedWell)) wellSel.value = prevSelectedWell;
  }
  const activeWell = wellSel ? wellSel.value : "";

  const fieldEntries = Array.from(fieldMap.entries())
    .filter(([k]) => !fieldFilter || k.toUpperCase().includes(fieldFilter))
    .sort((a, b) => a[0].localeCompare(b[0]));

  const wellEntries = Array.from(wellMap.entries())
    .filter(([k, info]) => {
      if (activeWell && info.well !== activeWell) return false;
      if (wellFilter && !k.toUpperCase().includes(wellFilter)) return false;
      return true;
    })
    .map(([k, info]) => [k, info.unit])
    .sort((a, b) => a[0].localeCompare(b[0]));

  const fCntEl = document.getElementById("fieldVecCount");
  const wCntEl = document.getElementById("wellVecCount");
  const oBadge = document.getElementById("otherVecBadge");
  if (fCntEl) fCntEl.textContent = String(fieldEntries.length);
  if (wCntEl) wCntEl.textContent = String(wellEntries.length);
  if (oBadge) oBadge.textContent = otherCount > 0 ? `+${otherCount.toLocaleString()} G/R` : "";

  const fieldList = document.getElementById("fieldVectorList");
  const wellList = document.getElementById("wellVectorList");
  if (fieldList) _populateVectorContainer(fieldList, fieldEntries, fieldEntries.length, "type to filter field");
  if (wellList) _populateVectorContainer(wellList, wellEntries, wellEntries.length, "pick a well or type to filter");
}

function highlightPresetBtn(name) {
  document.querySelectorAll(".preset-btn").forEach(b => {
    b.classList.toggle("btn-primary", b.dataset.preset === name);
  });
}

// =========================================================================
// Logs Tab
// =========================================================================

async function loadLogsForActiveCase() {
  const c = getActiveCase();
  const sel = document.getElementById("logFileSelect");
  const viewer = document.getElementById("logViewer");
  const sum = document.getElementById("logCaseSummary");
  sel.innerHTML = "";
  if (!c) {
    viewer.textContent = "No case selected.";
    return;
  }
  sum.textContent = `Files: ${c.files.join(", ")}`;
  const data = await fetchLogs(c.case_id);
  const logs = data.logs || {};
  const names = Object.keys(logs);
  if (!names.length) {
    viewer.textContent = `No .PRT or .MSG logs found for ${c.name}.`;
    return;
  }
  for (const name of names) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  }
  sel.onchange = () => { viewer.textContent = logs[sel.value] || ""; };
  viewer.textContent = logs[names[0]] || "";
}

// =========================================================================
// Import & Upload (Works in BOTH Python Backend Mode & 100% Static Mode!)
// =========================================================================

async function handleFolderImport() {
  const path = document.getElementById("dirPathInput").value.trim();
  if (!path) return;
  setStatus(`Auto-discovering simulation files from ${path}...`);
  try {
    const res = await apiJson("/api/load-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path })
    });
    const firstId = res.loaded && res.loaded.length ? res.loaded[0].case_id : null;
    for (const m of (res.loaded || [])) {
      if (m.has_2d) state.selected2DCaseIds.add(m.case_id);
    }
    const fileTotal = (res.loaded || []).reduce((acc, m) => acc + (m.files ? m.files.length : 0), 0);
    setStatus(`Auto-loaded ${res.loaded.length} case(s) (${fileTotal} associated files).`, "ok");
    hideCompanionBanner();
    await refreshCases(firstId);
  } catch (ex) {
    setStatus(`Import error: ${ex.message}`, "err");
  }
}

// =========================================================================
// Smart Auto-Discovery & Companion Loader (Folder Drop + Single-File Seed!)
// =========================================================================

let pendingSeedContext = null; // { seedInfo, partialCaseId }

function hideCompanionBanner() {
  pendingSeedContext = null;
  const el = document.getElementById("companionBanner");
  if (el) { el.style.display = "none"; el.innerHTML = ""; }
}

function showCompanionBanner(seedInfo, partialCaseId = null) {
  pendingSeedContext = { seedInfo, partialCaseId };
  const el = document.getElementById("companionBanner");
  if (!el) return;

  const incPreview = seedInfo.includes.length
    ? `Detected ${seedInfo.includes.length} INCLUDE(s): ${seedInfo.includes.slice(0, 4).join(", ")}${seedInfo.includes.length > 4 ? " ..." : ""}`
    : `Looking for companions of "${seedInfo.stem}" (.EGRID, .INIT, .UNRST, .SMSPEC, .UNSMRY, .DATA...)`;

  const headline = seedInfo.ext === ".data"
    ? `<b>Detected deck ${seedInfo.baseName}</b>`
    : `<b>Single file ${seedInfo.baseName} loaded</b> — auto-load its companion files?`;

  el.innerHTML = `
    <div>${headline}</div>
    <div class="cb-inc">${incPreview}</div>
    <div class="row" style="gap:5px;">
      <button id="btnAutoLoadCompanions" class="btn btn-primary btn-sm" style="flex:1;">Auto-Load All Associated Files</button>
      <button id="btnDismissCompanions" class="btn btn-sm" title="Dismiss">×</button>
    </div>
  `;
  el.style.display = "block";

  document.getElementById("btnAutoLoadCompanions").addEventListener("click", triggerCompanionFolderAutoLoad);
  document.getElementById("btnDismissCompanions").addEventListener("click", hideCompanionBanner);
}

async function collectFilesFromDirectoryHandle(dirHandle, prefix = "", depth = 0, out = []) {
  if (depth > 3) return out;
  const recognizedRe = /\.(egrid|grid|init|unrst|rst|x\d{4}|smspec|unsmry|smry|rsm|csv|prt|msg|data|inc|sch|wel|grdecl)$/i;
  const mpiMsgRe = /\.\d+\.msg$/i;
  for await (const [name, handle] of dirHandle.entries()) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "file") {
      if (recognizedRe.test(name) && !mpiMsgRe.test(name)) {
        const f = await handle.getFile();
        out.push({ file: f, relPath: rel });
      }
    } else if (handle.kind === "directory" && !name.startsWith(".") && depth < 3) {
      await collectFilesFromDirectoryHandle(handle, rel, depth + 1, out);
    }
  }
  return out;
}

async function triggerCompanionFolderAutoLoad() {
  if (!pendingSeedContext) return;
  const { seedInfo, partialCaseId } = pendingSeedContext;

  // Prefer modern File System Access API (Chrome/Edge) for seamless 1-click folder auto-scan
  if (typeof window.showDirectoryPicker === "function") {
    try {
      setStatus(`Select the folder containing ${seedInfo.baseName} to auto-load all companion files...`);
      const dirHandle = await window.showDirectoryPicker({ mode: "read" });
      setStatus(`Scanning folder for files associated with ${seedInfo.stem}...`);
      const entries = await collectFilesFromDirectoryHandle(dirHandle);
      await ingestFileEntries(entries, seedInfo, partialCaseId);
      return;
    } catch (ex) {
      if (ex && ex.name === "AbortError") {
        setStatus("Companion folder selection cancelled.");
        return;
      }
      // Fall through to webkitdirectory picker if showDirectoryPicker is blocked in iframe
    }
  }
  // Universal fallback (Firefox, Safari, or sandboxed iframe on HF Spaces)
  const inp = document.getElementById("companionFolderInput");
  if (inp) { inp.value = ""; inp.click(); }
}

async function collectFilesFromDropEvent(dataTransfer) {
  const items = Array.from(dataTransfer.items || []);
  const entries = [];

  const readEntry = (entry, prefix = "", depth = 0) => new Promise(resolve => {
    if (!entry || depth > 4) { resolve(); return; }
    if (entry.isFile) {
      entry.file(f => {
        entries.push({ file: f, relPath: prefix ? `${prefix}/${f.name}` : f.name });
        resolve();
      }, () => resolve());
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      const readBatch = () => {
        reader.readEntries(async batch => {
          if (!batch.length) { resolve(); return; }
          for (const child of batch) await readEntry(child, nextPrefix, depth + 1);
          readBatch();
        }, () => resolve());
      };
      readBatch();
    } else {
      resolve();
    }
  });

  if (items.some(it => typeof it.webkitGetAsEntry === "function")) {
    for (const it of items) {
      const entry = it.webkitGetAsEntry();
      if (entry) await readEntry(entry);
    }
    if (entries.length) return entries;
  }
  return Array.from(dataTransfer.files || []).map(f => ({ file: f, relPath: f.webkitRelativePath || f.name }));
}

/**
 * Cross-browser safe File -> ArrayBuffer reader (fixes Safari macOS NotFoundError
 * "The object can not be found here" on webkitdirectory / DataTransfer handles).
 */
async function readFileBufferSafe(file) {
  if (typeof file.arrayBuffer === "function") {
    try {
      return await file.arrayBuffer();
    } catch (_) {
      // Fall through to FileReader (more reliable on macOS Safari for folder-selected handles)
    }
  }
  return await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error || new Error(`Could not read ${file.name}`));
    fr.readAsArrayBuffer(file);
  });
}

async function ingestFileEntries(rawEntries, seedInfo = null, replaceCaseId = null) {
  const recognizedRe = /\.(egrid|grid|init|unrst|rst|x\d{4}|smspec|unsmry|smry|rsm|csv|prt|msg|data|inc|sch|wel|grdecl)$/i;
  const mpiMsgRe = /\.\d+\.msg$/i;
  // Filter out macOS AppleDouble resource forks (._*), .DS_Store, 0-byte placeholders, and MPI rank logs
  const entries = (rawEntries || []).filter(e =>
    e.file &&
    !e.file.name.startsWith("._") &&
    !e.file.name.startsWith(".") &&
    (e.file.size === undefined || e.file.size > 0) &&
    recognizedRe.test(e.file.name) &&
    !mpiMsgRe.test(e.file.name)
  );
  if (!entries.length) {
    setStatus("No recognized ECLIPSE/INTERSECT files found.", "err");
    return;
  }

  // Filter early BEFORE reading huge buffers when auto-loading companions for a specific seed file!
  let selectedEntries = entries;
  if (seedInfo) {
    const incNames = new Set(seedInfo.includes.map(p => p.replace(/\\/g, "/").split("/").pop().toLowerCase()));
    const prefix = seedInfo.stemUpper.split("_")[0].replace(/\d+$/, "");
    const filtered = entries.filter(e => {
      const base = e.file.name;
      const stemUp = base.replace(/\.[^.]+$/, "").toUpperCase();
      if (stemUp === seedInfo.stemUpper) return true;
      if (incNames.has(base.toLowerCase())) return true;
      if (/\.(inc|sch|wel|grdecl|data)$/i.test(base) && (prefix.length >= 3 && stemUp.startsWith(prefix))) return true;
      if (/\.(egrid|grid)$/i.test(base) && prefix.length >= 3 && stemUp.startsWith(prefix)) return true;
      return false;
    });
    if (filtered.length) selectedEntries = filtered;
  }

  const totalBytes = selectedEntries.reduce((acc, e) => acc + (e.file.size || 0), 0);
  setStatus(`Reading ${selectedEntries.length} file(s) (${(totalBytes / (1024 * 1024)).toFixed(1)} MB)...`);

  try {
    // Check if user dropped/picked ONLY ONE single file (trigger Smart Companion Auto-Discovery!)
    if (!seedInfo && selectedEntries.length === 1) {
      const f = selectedEntries[0].file;
      const buf = await readFileBufferSafe(f);
      const singleSeed = window.ClientEclParser.inspectSeedFile(f.name, buf);

      // If it's a pure .DATA or .INC deck alone, prompt 1-click folder auto-load with detected INCLUDE list
      if (singleSeed.ext === ".data" || singleSeed.ext === ".inc" || singleSeed.ext === ".sch") {
        showCompanionBanner(singleSeed, null);
        setStatus(`Detected ${f.name} (${singleSeed.includes.length} INCLUDEs) — click "Auto-Load All Associated Files" above.`, "ok");
        return;
      }

      // Otherwise parse what we already have immediately AND offer 1-click companion enrichment!
      const cid = `${singleSeed.stem}_${Math.random().toString(36).slice(2, 8)}`;
      const parsed = window.ClientEclParser.parseCaseFiles(cid, singleSeed.stem, [{ name: f.name, buffer: buf }], "Browser Local");
      if (parsed.meta.has_3d || parsed.meta.has_2d) {
        state.localCases[cid] = parsed;
        if (parsed.meta.has_2d) state.selected2DCaseIds.add(cid);
        setStatus(`Loaded ${f.name}. Click "Auto-Load All Associated Files" to add companions.`, "ok");
        showCompanionBanner(singleSeed, cid);
        await refreshCases(cid);
      } else {
        showCompanionBanner(singleSeed, null);
        setStatus(`${f.name} needs its companion files (e.g. .EGRID/.SMSPEC/.UNSMRY) — click Auto-Load above.`, "ok");
      }
      return;
    }

    // Read all selected File handles immediately (no setTimeout yields before reading, which breaks Safari handles!)
    const fileItems = [];
    let skippedCount = 0;
    for (const e of selectedEntries) {
      try {
        const buf = await readFileBufferSafe(e.file);
        if (buf && buf.byteLength > 0) {
          fileItems.push({ name: e.file.name, relPath: e.relPath, buffer: buf });
        }
      } catch (readErr) {
        skippedCount++;
        console.warn("Skipped unreadable file entry:", e.file.name, readErr);
      }
    }
    if (!fileItems.length) {
      setStatus("Could not read files from browser picker. On Safari/macOS, click 'Smart Load Case Folder' instead of dragging folders, or run 'python3 app.py'.", "err");
      return;
    }

    // Smart case grouping (case-insensitive stems, recursive .DATA INCLUDEs, cross-folder linking!)
    const groupedCases = window.ClientEclParser.discoverAndGroupCases(fileItems, seedInfo);
    if (!groupedCases.length) {
      setStatus("Could not assemble a valid 3D or 2D case from the selected files.", "err");
      return;
    }

    // Remove temporary partial single-file case if we just upgraded it with its full companion set
    if (replaceCaseId && state.localCases[replaceCaseId]) {
      delete state.localCases[replaceCaseId];
      state.selected2DCaseIds.delete(replaceCaseId);
      delete state.summaryCache[replaceCaseId];
      delete state.caseViewStates[replaceCaseId];
    }

    let firstId = null;
    let count = 0;
    let totalFilesUsed = 0;
    for (const grp of groupedCases) {
      setStatus(`Parsing ${grp.name} (${grp.items.length} associated files)...`);
      await new Promise(r => setTimeout(r, 0));
      const cid = `${grp.name}_${Math.random().toString(36).slice(2, 8)}`;
      const parsed = window.ClientEclParser.parseCaseFiles(cid, grp.name, grp.items, "Browser Local");
      if (parsed.meta.has_3d || parsed.meta.has_2d) {
        state.localCases[cid] = parsed;
        if (!firstId) firstId = cid;
        if (parsed.meta.has_2d) state.selected2DCaseIds.add(cid);
        count++;
        totalFilesUsed += grp.items.length;
      }
    }

    hideCompanionBanner();
    setStatus(`Auto-loaded ${count} case(s) from ${totalFilesUsed} associated file(s) locally in browser.`, "ok");
    await refreshCases(firstId);
  } catch (ex) {
    setStatus(`Import failed: ${ex.message}`, "err");
  }
}

async function handleFileUpload(fileList, seedInfo = null, replaceCaseId = null) {
  if (!fileList || !fileList.length) return;
  const entries = Array.from(fileList).map(f => ({ file: f, relPath: f.webkitRelativePath || f.name }));
  await ingestFileEntries(entries, seedInfo, replaceCaseId);
}

// =========================================================================
// Animation Loop
// =========================================================================

function stopAnimation() {
  if (state.playTimer) {
    clearInterval(state.playTimer);
    state.playTimer = null;
    document.getElementById("btnPlay").textContent = "Play";
  }
}

function toggleAnimation() {
  const c = getActiveCase();
  if (!c || c.timesteps.length <= 1) return;
  if (state.playTimer) {
    stopAnimation();
    return;
  }
  document.getElementById("btnPlay").textContent = "Pause";
  state.playTimer = setInterval(async () => {
    const maxStep = c.timesteps.length - 1;
    state.currentStep = (state.currentStep + 1) > maxStep ? 0 : state.currentStep + 1;
    document.getElementById("stepSlider").value = String(state.currentStep);
    await load3DProperty();
  }, 450);
}

// =========================================================================
// 3D Static PNG & Animated GIF Export
// =========================================================================

function export3DPng() {
  const c = getActiveCase();
  if (!c || !c.has_3d || !state.currentProp) {
    setStatus("Select a 3D case to export PNG.", "err");
    return;
  }
  const prop = state.currentPropName || "PROPERTY";
  const stepText = document.getElementById("stepLabel")?.textContent || "";
  const title = `${c.name} · ${prop}`;
  const slug = `${c.name}_${prop}_step${state.currentStep}`.replace(/[^a-zA-Z0-9_-]+/g, "_");
  viewer3d.exportPng(title, stepText, `${slug}.png`);
  setStatus(`Exported 3D PNG: ${slug}.png`, "ok");
}

async function export3DGif() {
  const c = getActiveCase();
  if (!c || !c.has_3d || !state.currentProp) {
    setStatus("Select a 3D case to export GIF.", "err");
    return;
  }
  if (!window.SimpleGifEncoder) {
    setStatus("GIF encoder not loaded.", "err");
    return;
  }
  stopAnimation();

  const btnGif = document.getElementById("btnExport3DGif");
  if (btnGif) btnGif.disabled = true;

  const selVal = document.getElementById("propSelect").value || "";
  const isDynamic = selVal.startsWith("dynamic:") && c.timesteps.length > 1;
  const prop = state.currentPropName || "PROPERTY";
  const origStep = state.currentStep;
  const origYaw = viewer3d.yaw;
  // Render frames natively at crisp HD (1280px wide) + build Adaptive 256-color Median-Cut palette!
  const gifTargetW = 1280;

  try {
    const capturedFrames = []; // [{rgba, delayMs, width, height}]

    if (isDynamic) {
      // Animate through every simulation timestep (exactly what Play button does)
      const totalSteps = c.timesteps.length;
      const stepStride = totalSteps > 45 ? Math.ceil(totalSteps / 40) : 1;
      const frames = [];
      for (let s = 0; s < totalSteps; s += stepStride) frames.push(s);
      if (frames[frames.length - 1] !== totalSteps - 1) frames.push(totalSteps - 1);

      for (let idx = 0; idx < frames.length; idx++) {
        const s = frames[idx];
        setStatus(`Rendering HD frame ${idx + 1} / ${frames.length} (Step ${s})...`);
        state.currentStep = s;
        document.getElementById("stepSlider").value = String(s);
        await load3DProperty();
        await new Promise(r => requestAnimationFrame(r));

        const stepText = document.getElementById("stepLabel")?.textContent || `Step ${s}`;
        const frameCanvas = viewer3d.captureCompositeCanvas(`${c.name} · ${prop}`, stepText, gifTargetW);
        const rgba = frameCanvas.getContext("2d").getImageData(0, 0, frameCanvas.width, frameCanvas.height).data;
        capturedFrames.push({
          rgba,
          width: frameCanvas.width,
          height: frameCanvas.height,
          delayMs: idx === frames.length - 1 ? 1100 : 360
        });
      }

      // Restore original timestep cleanly
      state.currentStep = origStep;
      document.getElementById("stepSlider").value = String(origStep);
      await load3DProperty();
    } else {
      // Static property / EGRID-only model: export a smooth 24-frame 360° HD turntable GIF!
      const nFrames = 24;
      for (let i = 0; i < nFrames; i++) {
        setStatus(`Rendering 360° HD frame ${i + 1} / ${nFrames}...`);
        viewer3d.yaw = origYaw + (i / nFrames) * Math.PI * 2;
        await new Promise(r => requestAnimationFrame(r));
        const frameCanvas = viewer3d.captureCompositeCanvas(`${c.name} · ${prop}`, "360° Turntable", gifTargetW);
        const rgba = frameCanvas.getContext("2d").getImageData(0, 0, frameCanvas.width, frameCanvas.height).data;
        capturedFrames.push({
          rgba,
          width: frameCanvas.width,
          height: frameCanvas.height,
          delayMs: 110
        });
      }
      viewer3d.yaw = origYaw;
      viewer3d.render();
    }

    // Build an adaptive 256-color Median-Cut palette from start/middle/end frames for banding-free HD quality
    setStatus(`Building adaptive HD palette & encoding ${capturedFrames.length} GIF frames...`);
    await new Promise(r => setTimeout(r, 0));
    const sampleIdx = [...new Set([0, Math.floor(capturedFrames.length / 2), capturedFrames.length - 1])];
    const paletteBundle = window.SimpleGifEncoder.buildAdaptivePalette(sampleIdx.map(i => capturedFrames[i].rgba), 256);

    const f0 = capturedFrames[0];
    const encoder = new window.SimpleGifEncoder(f0.width, f0.height, 360, paletteBundle);
    for (let i = 0; i < capturedFrames.length; i++) {
      encoder.addFrameFromRgba(capturedFrames[i].rgba, capturedFrames[i].delayMs);
    }

    const blob = encoder.finishBlob();
    const slug = `${c.name}_${prop}_${isDynamic ? "HD_animation" : "HD_360"}`.replace(/[^a-zA-Z0-9_-]+/g, "_");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${slug}.gif`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setStatus(`Exported HD GIF (${f0.width}×${f0.height}): ${slug}.gif (${(blob.size / 1024).toFixed(0)} KB)`, "ok");
  } catch (ex) {
    setStatus(`GIF export failed: ${ex.message}`, "err");
  } finally {
    if (btnGif) btnGif.disabled = false;
  }
}

// =========================================================================
// Initialization
// =========================================================================

window.addEventListener("DOMContentLoaded", async () => {
  viewer3d = new ReservoirViewer3D(
    document.getElementById("canvas3d"),
    document.getElementById("colorbarCanvas"),
    updateCellInspector
  );
  studio2d = new CurvesStudio2D(
    document.getElementById("chartsContainer"),
    document.getElementById("chartReadout")
  );

  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".view-section").forEach(v => v.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.view).classList.add("active");
      if (btn.dataset.view === "view3d") viewer3d.resize();
    });
  });

  document.getElementById("btnTheme").addEventListener("click", () => {
    document.body.classList.toggle("light");
    viewer3d.render();
    studio2d.render();
  });

  document.getElementById("btnLoadDir").addEventListener("click", handleFolderImport);
  document.getElementById("dirPathInput").addEventListener("keydown", e => {
    if (e.key === "Enter") handleFolderImport();
  });

  const folderIn = document.getElementById("folderUploadInput");
  document.getElementById("btnPickFolder").addEventListener("click", () => { folderIn.value = ""; folderIn.click(); });
  folderIn.addEventListener("change", e => handleFileUpload(e.target.files));

  const compFolderIn = document.getElementById("companionFolderInput");
  if (compFolderIn) {
    compFolderIn.addEventListener("change", e => {
      const ctx = pendingSeedContext;
      handleFileUpload(e.target.files, ctx ? ctx.seedInfo : null, ctx ? ctx.partialCaseId : null);
    });
  }

  const dz = document.getElementById("dropZone");
  const fileIn = document.getElementById("fileUploadInput");
  dz.addEventListener("click", () => { fileIn.value = ""; fileIn.click(); });
  fileIn.addEventListener("change", e => handleFileUpload(e.target.files));
  dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", async e => {
    e.preventDefault();
    dz.classList.remove("dragover");
    const entries = await collectFilesFromDropEvent(e.dataTransfer);
    await ingestFileEntries(entries);
  });

  document.getElementById("propSelect").addEventListener("change", async () => {
    await load3DProperty();
    saveCurrent3DViewState();
  });
  document.getElementById("cmapSelect").addEventListener("change", e => {
    viewer3d.colormap = e.target.value;
    viewer3d.drawColorbar();
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("btnSwapColors").addEventListener("click", toggleSwapColors);
  document.getElementById("btnSwapColorsBar").addEventListener("click", toggleSwapColors);
  document.getElementById("renderModeSelect").addEventListener("change", e => {
    viewer3d.renderMode = e.target.value;
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("btnResetCam").addEventListener("click", () => { viewer3d.resetCamera(); saveCurrent3DViewState(); });
  document.getElementById("btnTopView").addEventListener("click", () => { viewer3d.setPresetView("top"); saveCurrent3DViewState(); });
  document.getElementById("btnIsoView").addEventListener("click", () => { viewer3d.setPresetView("iso"); saveCurrent3DViewState(); });
  document.getElementById("chkWireframe").addEventListener("change", e => {
    viewer3d.wireframe = e.target.checked;
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("chkShowWells").addEventListener("change", e => {
    viewer3d.showWells = e.target.checked;
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("chkGlobalScale").addEventListener("change", e => {
    viewer3d.lockGlobalScale = e.target.checked;
    viewer3d.drawColorbar();
    viewer3d.render();
    saveCurrent3DViewState();
  });

  document.getElementById("stepSlider").addEventListener("input", async e => {
    stopAnimation();
    state.currentStep = parseInt(e.target.value, 10);
    await load3DProperty();
    saveCurrent3DViewState();
  });
  document.getElementById("btnPlay").addEventListener("click", toggleAnimation);
  document.getElementById("btnExport3DPng").addEventListener("click", export3DPng);
  document.getElementById("btnExport3DGif").addEventListener("click", export3DGif);

  document.getElementById("slZExag").addEventListener("input", e => {
    viewer3d.zExag = parseFloat(e.target.value);
    document.getElementById("lblZExag").textContent = `${viewer3d.zExag}x`;
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("slExplode").addEventListener("input", e => {
    viewer3d.explodePct = parseFloat(e.target.value);
    document.getElementById("lblExplode").textContent = `${viewer3d.explodePct}%`;
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("slIMax").addEventListener("input", e => {
    viewer3d.iMax = parseInt(e.target.value, 10);
    document.getElementById("lblIMax").textContent = String(viewer3d.iMax);
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("slJMax").addEventListener("input", e => {
    viewer3d.jMax = parseInt(e.target.value, 10);
    document.getElementById("lblJMax").textContent = String(viewer3d.jMax);
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("slKFilter").addEventListener("input", e => {
    viewer3d.kFilter = parseInt(e.target.value, 10);
    document.getElementById("lblKFilter").textContent = viewer3d.kFilter === 0 ? "All" : `K=${viewer3d.kFilter}`;
    viewer3d.render();
    saveCurrent3DViewState();
  });
  document.getElementById("slCutMin").addEventListener("input", e => {
    viewer3d.cutMinPct = parseFloat(e.target.value);
    document.getElementById("lblCutMin").textContent = `${viewer3d.cutMinPct}%`;
    viewer3d.render();
    saveCurrent3DViewState();
  });

  document.querySelectorAll(".preset-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      studio2d.preset = btn.dataset.preset;
      highlightPresetBtn(btn.dataset.preset);
      studio2d.render();
    });
  });
  document.getElementById("xUnitSelect").addEventListener("change", e => {
    studio2d.xUnit = e.target.value;
    studio2d.render();
  });
  document.getElementById("customLayoutSelect").addEventListener("change", e => {
    studio2d.customLayout = e.target.value;
    studio2d.render();
  });
  document.getElementById("chkLogY").addEventListener("change", e => {
    studio2d.logY = e.target.checked;
    studio2d.render();
  });
  const refreshPickers = () => {
    const summaries = Array.from(state.selected2DCaseIds).map(id => state.summaryCache[id]).filter(Boolean);
    renderVectorPicker(summaries);
  };
  document.getElementById("fieldVecSearch").addEventListener("input", refreshPickers);
  document.getElementById("wellVecSearch").addEventListener("input", refreshPickers);
  document.getElementById("wellFilterSelect").addEventListener("change", refreshPickers);
  document.getElementById("btnClearCustom").addEventListener("click", () => {
    studio2d.customVectors = [];
    refreshPickers();
    studio2d.render();
  });
  document.getElementById("btnExportPng").addEventListener("click", () => studio2d.exportPng());
  document.getElementById("btnExportCsv").addEventListener("click", () => studio2d.exportCsv());
  document.getElementById("btnExportSvg").addEventListener("click", () => studio2d.exportSvg());

  await detectRuntimeMode();
  await refreshCases();
  preloadDeferredStaticCases();
});
