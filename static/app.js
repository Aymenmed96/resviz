/**
 * ResViz Main Dashboard Controller
 * Connects UI controls, File Upload / Folder Import, 3D Viewer, 2D Curves Studio, and Logs.
 */

const state = {
  cases: [],
  activeCaseId: null,
  selected2DCaseIds: new Set(),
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
// Sidebar Case List & Import Handlers
// =========================================================================

function renderCaseList() {
  const list = document.getElementById("caseCount");
  list.textContent = String(state.cases.length);
  const container = document.getElementById("caseList");
  container.innerHTML = "";

  for (const c of state.cases) {
    const item = document.createElement("div");
    item.className = `case-item${c.case_id === state.activeCaseId ? " active" : ""}`;

    const checked = state.selected2DCaseIds.has(c.case_id) ? "checked" : "";
    const badges = [
      c.has_3d ? `<span class="badge">3D ${c.grid.nx}×${c.grid.ny}×${c.grid.nz}</span>` : "",
      c.has_2d ? `<span class="badge badge-2d">2D (${c.summary_count})</span>` : ""
    ].join("");

    item.innerHTML = `
      <div class="row-between">
        <label class="row" style="cursor:pointer;flex:1;" onclick="event.stopPropagation()">
          <input type="checkbox" class="case-2d-chk" data-id="${c.case_id}" ${checked} />
          <span class="case-name">${c.name}</span>
        </label>
        <button class="btn btn-sm case-del-btn" data-id="${c.case_id}" title="Remove case" style="padding:1px 6px;">×</button>
      </div>
      <div style="margin-top:4px;">${badges}</div>
      <div class="case-meta">${c.unit_system} · ${c.timesteps.length} restart steps · ${c.files.length} files</div>
    `;

    item.addEventListener("click", () => selectActiveCase(c.case_id));
    item.querySelector(".case-2d-chk").addEventListener("change", async e => {
      if (e.target.checked) state.selected2DCaseIds.add(c.case_id);
      else state.selected2DCaseIds.delete(c.case_id);
      await refresh2DStudio();
    });
    item.querySelector(".case-del-btn").addEventListener("click", async e => {
      e.stopPropagation();
      await apiJson(`/api/case/${encodeURIComponent(c.case_id)}`, { method: "DELETE" });
      state.selected2DCaseIds.delete(c.case_id);
      delete state.summaryCache[c.case_id];
      await refreshCases();
    });

    container.appendChild(item);
  }
}

async function refreshCases(autoSelectId = null) {
  const data = await apiJson("/api/cases");
  state.cases = data.cases || [];

  // Default: check first 2 cases for 2D comparison (e.g., SPE1CASE1 + SPE1CASE2)
  if (state.selected2DCaseIds.size === 0 && state.cases.length > 0) {
    state.cases.slice(0, 2).forEach(c => {
      if (c.has_2d) state.selected2DCaseIds.add(c.case_id);
    });
  }

  if (autoSelectId && state.cases.some(c => c.case_id === autoSelectId)) {
    state.activeCaseId = autoSelectId;
  } else if (!state.cases.some(c => c.case_id === state.activeCaseId)) {
    state.activeCaseId = state.cases.length ? state.cases[0].case_id : null;
  }

  renderCaseList();
  if (state.activeCaseId) {
    await selectActiveCase(state.activeCaseId);
  }
  await refresh2DStudio();
}

async function selectActiveCase(caseId) {
  stopAnimation();
  state.activeCaseId = caseId;
  renderCaseList();

  const c = getActiveCase();
  const banner = document.getElementById("activeCaseBanner");
  if (!c) {
    banner.textContent = "No case selected";
    return;
  }
  banner.textContent = `Active: ${c.name} (${c.source_format} | ${c.unit_system})`;

  // Populate 3D property dropdown (Dynamic + Static)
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

  // Pick a great default property (SGAS for 3-phase SPE1, SWAT for waterflood, else PRESSURE/PORO)
  const preferred = ["dynamic:SGAS", "dynamic:PRESSURE", "dynamic:SWAT", "static:PERMX", "static:PORO"];
  for (const pref of preferred) {
    if (Array.from(propSel.options).some(o => o.value === pref)) {
      propSel.value = pref;
      break;
    }
  }

  // Configure timestep slider
  const stepSlider = document.getElementById("stepSlider");
  const maxStep = Math.max(0, c.timesteps.length - 1);
  stepSlider.max = String(maxStep);
  // Start at middle/final step for dynamic visualization so gas/water front is immediately visible!
  state.currentStep = maxStep > 0 ? Math.min(maxStep, Math.ceil(maxStep * 0.6)) : 0;
  stepSlider.value = String(state.currentStep);

  // Load 3D grid geometry & initial property
  if (c.has_3d) {
    const grid = await apiJson(`/api/case/${encodeURIComponent(c.case_id)}/grid`);
    state.currentGrid = grid;
    viewer3d.setGrid(grid);

    const slI = document.getElementById("slIMax");
    const slJ = document.getElementById("slJMax");
    const slK = document.getElementById("slKFilter");
    slI.max = String(grid.nx); slI.value = String(grid.nx);
    slJ.max = String(grid.ny); slJ.value = String(grid.ny);
    slK.max = String(grid.nz); slK.value = "0";
    document.getElementById("lblIMax").textContent = String(grid.nx);
    document.getElementById("lblJMax").textContent = String(grid.ny);
    document.getElementById("lblKFilter").textContent = "All";

    // Adjust default Z exaggeration automatically based on reservoir aspect ratio
    const dxSpan = Math.max(1, grid.bounds.xmax - grid.bounds.xmin);
    const dzSpan = Math.max(1, grid.bounds.zmax - grid.bounds.zmin);
    const autoZ = Math.max(2, Math.min(40, Math.round((dxSpan / dzSpan) * 0.25)));
    viewer3d.zExag = autoZ;
    document.getElementById("slZExag").value = String(autoZ);
    document.getElementById("lblZExag").textContent = `${autoZ}x`;

    // Render 3D wells summary card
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
      wellBox.textContent = "No 3D well trajectories detected (upload .UNRST with ZWEL/IWEL/ICON or .DATA deck).";
    }

    await load3DProperty();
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

  const data = await apiJson(
    `/api/case/${encodeURIComponent(c.case_id)}/prop?name=${encodeURIComponent(propName)}&kind=${kind}&step=${state.currentStep}`
  );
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

  if (viewer3d.selectedCellIdx !== null) {
    updateCellInspector(viewer3d.selectedCellIdx);
  }
}

function updateCellInspector(cellIdx) {
  const g = state.currentGrid;
  const p = state.currentProp;
  if (!g || !p) return;
  const i = (cellIdx % g.nx) + 1;
  const j = (Math.floor(cellIdx / g.nx) % g.ny) + 1;
  const k = Math.floor(cellIdx / (g.nx * g.ny)) + 1;
  const cen = g.centers[cellIdx];
  const sz = g.sizes[cellIdx];
  const val = p.values[cellIdx];
  document.getElementById("cellInspector").innerHTML = `
    Cell (I,J,K): <b>(${i}, ${j}, ${k})</b> [idx=${cellIdx}]<br/>
    Center X,Y,Z: ${cen[0].toFixed(1)}, ${cen[1].toFixed(1)}, ${cen[2].toFixed(1)}<br/>
    Size dX,dY,dZ: ${sz[0].toFixed(1)} × ${sz[1].toFixed(1)} × ${sz[2].toFixed(1)}<br/>
    <b>${p.name}</b> = <b>${val !== null ? val.toLocaleString() : "N/A"}</b>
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
      state.summaryCache[cid] = await apiJson(`/api/case/${encodeURIComponent(cid)}/summary`);
    }
    summaries.push(state.summaryCache[cid]);
  }
  studio2d.setData(summaries);
  renderVectorPicker(summaries);
}

function renderVectorPicker(summaries) {
  const filter = (document.getElementById("vecSearch").value || "").trim().toUpperCase();
  const list = document.getElementById("vectorList");
  const vecMap = new Map();
  for (const s of summaries) {
    for (const k of Object.keys(s.vectors || {})) {
      if (k === "TIME") continue;
      if (filter && !k.toUpperCase().includes(filter)) continue;
      if (!vecMap.has(k)) vecMap.set(k, s.units[k] || "");
    }
  }

  list.innerHTML = "";
  for (const [k, unit] of Array.from(vecMap.entries()).sort()) {
    const row = document.createElement("label");
    row.className = "vec-item";
    const checked = studio2d.customVectors.includes(k) ? "checked" : "";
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
    list.appendChild(row);
  }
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
  const data = await apiJson(`/api/case/${encodeURIComponent(c.case_id)}/logs`);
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
// Upload & Folder Import
// =========================================================================

async function handleFolderImport() {
  const path = document.getElementById("dirPathInput").value.trim();
  if (!path) return;
  setStatus(`Scanning ${path}...`);
  try {
    const res = await apiJson("/api/load-dir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path })
    });
    const firstId = res.loaded && res.loaded.length ? res.loaded[0].case_id : null;
    for (const m of (res.loaded || [])) {
      if (m.has_2d) state.selected2DCaseIds.add(m.case_id);
    }
    setStatus(`Imported ${res.loaded.length} case(s) from folder.`, "ok");
    await refreshCases(firstId);
  } catch (ex) {
    setStatus(`Import error: ${ex.message}`, "err");
  }
}

async function handleFileUpload(fileList) {
  if (!fileList || !fileList.length) return;
  setStatus(`Uploading ${fileList.length} file(s)...`);
  try {
    const files_b64 = [];
    for (const f of fileList) {
      const buf = await f.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      files_b64.push({ name: f.name, content_b64: btoa(bin) });
    }
    const baseName = fileList[0].name.replace(/\.[^.]+$/, "") || "UploadedCase";
    const res = await apiJson("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_name: baseName, files: files_b64 })
    });
    const firstId = res.loaded && res.loaded.length ? res.loaded[0].case_id : null;
    for (const m of (res.loaded || [])) {
      if (m.has_2d) state.selected2DCaseIds.add(m.case_id);
    }
    setStatus(`Uploaded & parsed ${res.loaded.length} case(s).`, "ok");
    await refreshCases(firstId);
  } catch (ex) {
    setStatus(`Upload failed: ${ex.message}`, "err");
  }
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

  // Tabs
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".view-section").forEach(v => v.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.view).classList.add("active");
      if (btn.dataset.view === "view3d") viewer3d.resize();
    });
  });

  // Theme toggle
  document.getElementById("btnTheme").addEventListener("click", () => {
    document.body.classList.toggle("light");
    viewer3d.render();
    studio2d.render();
  });

  // Folder import & drag-drop upload
  document.getElementById("btnLoadDir").addEventListener("click", handleFolderImport);
  document.getElementById("dirPathInput").addEventListener("keydown", e => {
    if (e.key === "Enter") handleFolderImport();
  });

  const dz = document.getElementById("dropZone");
  const fileIn = document.getElementById("fileUploadInput");
  dz.addEventListener("click", () => fileIn.click());
  fileIn.addEventListener("change", e => handleFileUpload(e.target.files));
  dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", e => {
    e.preventDefault();
    dz.classList.remove("dragover");
    handleFileUpload(e.dataTransfer.files);
  });

  // 3D Controls
  document.getElementById("propSelect").addEventListener("change", load3DProperty);
  document.getElementById("cmapSelect").addEventListener("change", e => {
    viewer3d.colormap = e.target.value;
    viewer3d.drawColorbar();
    viewer3d.render();
  });
  document.getElementById("renderModeSelect").addEventListener("change", e => {
    viewer3d.renderMode = e.target.value;
    viewer3d.render();
  });
  document.getElementById("btnResetCam").addEventListener("click", () => viewer3d.resetCamera());
  document.getElementById("btnTopView").addEventListener("click", () => viewer3d.setPresetView("top"));
  document.getElementById("btnIsoView").addEventListener("click", () => viewer3d.setPresetView("iso"));
  document.getElementById("chkWireframe").addEventListener("change", e => {
    viewer3d.wireframe = e.target.checked;
    viewer3d.render();
  });
  document.getElementById("chkShowWells").addEventListener("change", e => {
    viewer3d.showWells = e.target.checked;
    viewer3d.render();
  });
  document.getElementById("chkGlobalScale").addEventListener("change", e => {
    viewer3d.lockGlobalScale = e.target.checked;
    viewer3d.drawColorbar();
    viewer3d.render();
  });

  document.getElementById("stepSlider").addEventListener("input", async e => {
    stopAnimation();
    state.currentStep = parseInt(e.target.value, 10);
    await load3DProperty();
  });
  document.getElementById("btnPlay").addEventListener("click", toggleAnimation);

  document.getElementById("slZExag").addEventListener("input", e => {
    viewer3d.zExag = parseFloat(e.target.value);
    document.getElementById("lblZExag").textContent = `${viewer3d.zExag}x`;
    viewer3d.render();
  });
  document.getElementById("slExplode").addEventListener("input", e => {
    viewer3d.explodePct = parseFloat(e.target.value);
    document.getElementById("lblExplode").textContent = `${viewer3d.explodePct}%`;
    viewer3d.render();
  });
  document.getElementById("slIMax").addEventListener("input", e => {
    viewer3d.iMax = parseInt(e.target.value, 10);
    document.getElementById("lblIMax").textContent = String(viewer3d.iMax);
    viewer3d.render();
  });
  document.getElementById("slJMax").addEventListener("input", e => {
    viewer3d.jMax = parseInt(e.target.value, 10);
    document.getElementById("lblJMax").textContent = String(viewer3d.jMax);
    viewer3d.render();
  });
  document.getElementById("slKFilter").addEventListener("input", e => {
    viewer3d.kFilter = parseInt(e.target.value, 10);
    document.getElementById("lblKFilter").textContent = viewer3d.kFilter === 0 ? "All" : `K=${viewer3d.kFilter}`;
    viewer3d.render();
  });
  document.getElementById("slCutMin").addEventListener("input", e => {
    viewer3d.cutMinPct = parseFloat(e.target.value);
    document.getElementById("lblCutMin").textContent = `${viewer3d.cutMinPct}%`;
    viewer3d.render();
  });

  // 2D Controls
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
  document.getElementById("chkLogY").addEventListener("change", e => {
    studio2d.logY = e.target.checked;
    studio2d.render();
  });
  document.getElementById("vecSearch").addEventListener("input", () => {
    const summaries = Array.from(state.selected2DCaseIds).map(id => state.summaryCache[id]).filter(Boolean);
    renderVectorPicker(summaries);
  });
  document.getElementById("btnExportCsv").addEventListener("click", () => studio2d.exportCsv());
  document.getElementById("btnExportSvg").addEventListener("click", () => studio2d.exportSvg());

  await refreshCases();
});
