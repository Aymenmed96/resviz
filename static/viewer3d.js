/**
 * ResViz Interactive 3D Reservoir Viewer & 2D Layer Map Engine (Zero Dependencies).
 *
 * Features:
 *  - Perspective 3D hexahedral block renderer with depth sorting & directional face lighting
 *  - Smooth Orbit (left-drag), Pan (right/Shift-drag), Zoom (wheel)
 *  - Vertical Z-Exaggeration, Exploded K-Layer separation, I/J/K slicing, min-value cutoff
 *  - 6 Scientific colormaps (Turbo, Viridis, Plasma, Inferno, Jet, Coolwarm)
 *  - Click-to-inspect cell picking in both 3D perspective and 2D I-J layer map modes
 */

const COLORMAPS = {
  turbo: [
    [48, 18, 59], [70, 107, 227], [40, 188, 235], [50, 242, 152],
    [164, 252, 60], [238, 207, 58], [251, 126, 33], [208, 47, 5], [122, 4, 3]
  ],
  viridis: [
    [68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142],
    [38, 130, 142], [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37]
  ],
  plasma: [
    [13, 8, 135], [84, 2, 163], [139, 10, 165], [185, 50, 137],
    [219, 92, 104], [244, 136, 73], [254, 188, 43], [240, 249, 33]
  ],
  inferno: [
    [0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99],
    [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]
  ],
  jet: [
    [0, 0, 143], [0, 0, 255], [0, 143, 255], [0, 255, 255],
    [143, 255, 111], [255, 255, 0], [255, 143, 0], [255, 0, 0], [128, 0, 0]
  ],
  coolwarm: [
    [59, 76, 192], [112, 146, 243], [178, 204, 251], [230, 230, 230],
    [247, 184, 156], [229, 112, 88], [180, 4, 38]
  ]
};

function sampleColormap(name, t) {
  const stops = COLORMAPS[name] || COLORMAPS.turbo;
  const u = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i0 = Math.floor(u);
  const i1 = Math.min(stops.length - 1, i0 + 1);
  const f = u - i0;
  const c0 = stops[i0], c1 = stops[i1];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * f),
    Math.round(c0[1] + (c1[1] - c0[1]) * f),
    Math.round(c0[2] + (c1[2] - c0[2]) * f)
  ];
}

class ReservoirViewer3D {
  constructor(canvas, colorbarCanvas, onSelectCell) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.cbCanvas = colorbarCanvas;
    this.onSelectCell = onSelectCell;

    this.grid = null;
    this.propData = null;
    this.colormap = "turbo";
    this.renderMode = "3d"; // "3d" | "2d_ij"
    this.wireframe = true;
    this.showWells = true;
    this.lockGlobalScale = true;

    // Camera state
    this.yaw = -0.68;
    this.pitch = 0.56;
    this.zoom = 1.15;
    this.panX = 0;
    this.panY = 0;

    // Geometry / Filter state
    this.zExag = 12;
    this.explodePct = 0;
    this.iMax = 9999;
    this.jMax = 9999;
    this.kFilter = 0; // 0 = all layers, 1..nz = specific layer
    this.cutMinPct = 0;

    this.selectedCellIdx = null;
    this._hitPolys = []; // [{cellIdx, poly: [[x,y],...]}] sorted back-to-front for picking
    this._isDragging = false;

    this._bindEvents();
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  _isFlatCoords(g) {
    return g && g.centers && g.centers.length === g.nx * g.ny * g.nz * 3 && typeof g.centers[0] === "number";
  }

  _getCenter(g, c, flat) {
    if (flat) { const k = c * 3; return [g.centers[k], g.centers[k + 1], g.centers[k + 2]]; }
    return g.centers[c];
  }

  _getSize(g, c, flat) {
    if (flat) { const k = c * 3; return [g.sizes[k], g.sizes[k + 1], g.sizes[k + 2]]; }
    return g.sizes[c];
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(300, Math.floor(rect.height * dpr));
    this.dpr = dpr;
    this.render();
  }

  setGrid(grid) {
    this.grid = grid;
    this.propData = null; // Never leak stale property values from a previous case!
    this.iMax = grid.nx;
    this.jMax = grid.ny;
    this.kFilter = 0;
    this.selectedCellIdx = null;
    this.resetCamera();
  }

  setProperty(propData) {
    this.propData = propData;
    this.drawColorbar();
    this.render();
  }

  resetCamera() {
    this.yaw = -0.68;
    this.pitch = 0.56;
    this.zoom = 1.12;
    this.panX = 0;
    this.panY = 0;
    this.render();
  }

  setPresetView(preset) {
    if (preset === "top") {
      this.yaw = 0.0;
      this.pitch = 1.52;
    } else {
      this.yaw = -0.68;
      this.pitch = 0.56;
    }
    this.panX = 0;
    this.panY = 0;
    this.render();
  }

  _bindEvents() {
    let dragging = false;
    let panMode = false;
    let moved = false;
    let lx = 0, ly = 0;

    this.canvas.addEventListener("contextmenu", e => e.preventDefault());
    this.canvas.addEventListener("mousedown", e => {
      dragging = true;
      this._isDragging = true;
      moved = false;
      panMode = e.button === 2 || e.shiftKey;
      lx = e.clientX;
      ly = e.clientY;
    });
    window.addEventListener("mousemove", e => {
      if (!dragging) return;
      const dx = e.clientX - lx;
      const dy = e.clientY - ly;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      lx = e.clientX;
      ly = e.clientY;
      if (panMode || this.renderMode === "2d_ij") {
        this.panX += dx;
        this.panY += dy;
      } else {
        this.yaw += dx * 0.008;
        this.pitch = Math.max(-1.54, Math.min(1.54, this.pitch + dy * 0.008));
      }
      this.render();
    });
    window.addEventListener("mouseup", () => {
      if (dragging) {
        dragging = false;
        this._isDragging = false;
        if (moved) this.render(); // Snap to crisp full-detail render after drag
      }
    });

    this.canvas.addEventListener("wheel", e => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.10 : 0.91;
      this.zoom = Math.max(0.25, Math.min(6.0, this.zoom * factor));
      this.render();
    }, { passive: false });

    this.canvas.addEventListener("click", e => {
      if (moved || !this.grid) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left) * this.dpr;
      const my = (e.clientY - rect.top) * this.dpr;
      const hit = this._pickCell(mx, my);
      if (hit !== null) {
        this.selectedCellIdx = hit;
        this.render();
        if (this.onSelectCell) this.onSelectCell(hit);
      }
    });
  }

  _pickCell(px, py) {
    // _hitPolys is stored back-to-front; iterate backwards to pick front-most visible cell
    for (let idx = this._hitPolys.length - 1; idx >= 0; idx--) {
      const item = this._hitPolys[idx];
      if (this._pointInPoly(px, py, item.poly)) return item.cellIdx;
    }
    return null;
  }

  _pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  getScaleBounds() {
    if (!this.propData) return [0, 1];
    const lo = this.lockGlobalScale ? this.propData.global_min : this.propData.min;
    const hi = this.lockGlobalScale ? this.propData.global_max : this.propData.max;
    return hi > lo ? [lo, hi] : [lo, lo + 1e-6];
  }

  drawColorbar() {
    if (!this.cbCanvas) return;
    const ctx = this.cbCanvas.getContext("2d");
    const w = this.cbCanvas.width, h = this.cbCanvas.height;
    for (let y = 0; y < h; y++) {
      const t = 1 - y / (h - 1);
      const [r, g, b] = sampleColormap(this.colormap, t);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, y, w, 1);
    }
    const [lo, hi] = this.getScaleBounds();
    const fmt = v => Math.abs(v) >= 100 ? v.toFixed(1) : (Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));
    document.getElementById("cbMax").textContent = fmt(hi);
    document.getElementById("cbMid").textContent = fmt(0.5 * (lo + hi));
    document.getElementById("cbMin").textContent = fmt(lo);
  }

  render() {
    const ctx = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);
    this._hitPolys = [];

    if (!this.grid || !this.propData) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = `${14 * this.dpr}px Segoe UI`;
      ctx.textAlign = "center";
      ctx.fillText("Load an ECLIPSE or INTERSECT case with .EGRID/.INIT/.UNRST to render 3D reservoir", W / 2, H / 2);
      return;
    }

    if (this.renderMode === "2d_ij") {
      this._render2DLayerMap(ctx, W, H);
    } else {
      this._render3DPerspective(ctx, W, H);
    }
  }

  _render2DLayerMap(ctx, W, H) {
    const g = this.grid;
    const vals = this.propData.values;
    const [lo, hi] = this.getScaleBounds();
    const kLayer = this.kFilter > 0 ? Math.min(g.nz - 1, this.kFilter - 1) : 0;
    const cutVal = lo + (this.cutMinPct / 100) * (hi - lo);

    const margin = 52 * this.dpr;
    const availW = W - margin * 2 - 70 * this.dpr;
    const availH = H - margin * 2;
    const cellPx = Math.min(availW / g.nx, availH / g.ny) * this.zoom;
    const ox = (W - 70 * this.dpr - cellPx * g.nx) / 2 + this.panX * this.dpr;
    const oy = (H - cellPx * g.ny) / 2 + this.panY * this.dpr;

    ctx.font = `${12 * this.dpr}px Consolas`;
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "left";
    ctx.fillText(`2D Layer Map — Layer K = ${kLayer + 1} of ${g.nz} (use K Layer Filter slider to switch layers)`, 14 * this.dpr, H - 14 * this.dpr);

    const drawWire2D = this.wireframe && cellPx >= 5 * this.dpr;
    const pad = drawWire2D ? 0 : 0.6;
    const recordHits = (Math.min(g.ny, this.jMax) * Math.min(g.nx, this.iMax)) <= 60000;

    for (let j = 0; j < Math.min(g.ny, this.jMax); j++) {
      for (let i = 0; i < Math.min(g.nx, this.iMax); i++) {
        const c = i + g.nx * (j + g.ny * kLayer);
        if (!g.actnum[c]) continue;
        const v = vals[c];
        if (v === null || v === undefined || !Number.isFinite(v) || v < cutVal) continue;
        const t = (v - lo) / (hi - lo);
        const [r, gr, b] = sampleColormap(this.colormap, t);
        const x = ox + i * cellPx;
        const y = oy + j * cellPx;

        ctx.fillStyle = `rgb(${r},${gr},${b})`;
        ctx.fillRect(x, y, cellPx + pad, cellPx + pad);
        if (drawWire2D || c === this.selectedCellIdx) {
          ctx.strokeStyle = c === this.selectedCellIdx ? "#ffffff" : "rgba(15,23,42,0.45)";
          ctx.lineWidth = (c === this.selectedCellIdx ? 2.5 : 0.8) * this.dpr;
          ctx.strokeRect(x, y, cellPx, cellPx);
        }
        if (recordHits) {
          this._hitPolys.push({
            cellIdx: c,
            poly: [[x, y], [x + cellPx, y], [x + cellPx, y + cellPx], [x, y + cellPx]]
          });
        }
      }
    }

    // Overlay 2D wellhead & perforation markers on the active K layer
    if (this.showWells && g.wells && g.wells.length) {
      for (const w of g.wells) {
        const hi = w.head_i, hj = w.head_j;
        if (hi >= Math.min(g.nx, this.iMax) || hj >= Math.min(g.ny, this.jMax)) continue;
        const wx = ox + (hi + 0.5) * cellPx;
        const wy = oy + (hj + 0.5) * cellPx;
        const isInj = w.well_type === "INJE";
        const perfInLayer = (w.completions || []).some(cm => cm.k === kLayer);
        const col = isInj ? "#38bdf8" : "#f97316";

        ctx.save();
        ctx.beginPath();
        ctx.arc(wx, wy, Math.max(6, cellPx * 0.24), 0, Math.PI * 2);
        ctx.fillStyle = perfInLayer ? col : "rgba(15,23,42,0.75)";
        ctx.fill();
        ctx.lineWidth = 2.2 * this.dpr;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();

        // Symbol inside marker: triangle for injector, dot for producer
        ctx.fillStyle = "#ffffff";
        ctx.font = `bold ${11 * this.dpr}px Consolas`;
        ctx.textAlign = "center";
        ctx.fillText(isInj ? "▲" : "●", wx, wy + 4 * this.dpr);

        // Label badge
        const tag = `${w.name} (${isInj ? w.fluid : "PROD"})`;
        ctx.font = `bold ${11 * this.dpr}px Segoe UI`;
        const tw = ctx.measureText(tag).width + 10 * this.dpr;
        const bx = wx - tw / 2, by = wy - Math.max(22, cellPx * 0.45);
        ctx.fillStyle = "rgba(15,23,42,0.88)";
        ctx.fillRect(bx, by - 12 * this.dpr, tw, 16 * this.dpr);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2 * this.dpr;
        ctx.strokeRect(bx, by - 12 * this.dpr, tw, 16 * this.dpr);
        ctx.fillStyle = "#f8fafc";
        ctx.fillText(tag, wx, by);
        ctx.restore();
      }
    }
  }

  _render3DPerspective(ctx, W, H) {
    const g = this.grid;
    const vals = this.propData.values;
    const [lo, hi] = this.getScaleBounds();
    const cutVal = lo + (this.cutMinPct / 100) * (hi - lo);

    const b = g.bounds;
    const cx0 = 0.5 * (b.xmin + b.xmax);
    const cy0 = 0.5 * (b.ymin + b.ymax);
    const cz0 = 0.5 * (b.zmin + b.zmax);
    const spanXY = Math.max(1e-3, Math.max(b.xmax - b.xmin, b.ymax - b.ymin));
    const normScale = 2.0 / spanXY;

    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);

    const camDist = 4.2;
    const focal = Math.min(W, H) * 0.92 * this.zoom;
    const screenCX = (W - 60 * this.dpr) * 0.5 + this.panX * this.dpr;
    const screenCY = H * 0.52 + this.panY * this.dpr;

    // Project 3D world point -> camera space & screen space
    const project = (wx, wy, wz) => {
      const nx = (wx - cx0) * normScale;
      const ny = (wy - cy0) * normScale;
      // Reservoir Z increases downward; invert so shallower layer K=1 renders on top
      const nz = -(wz - cz0) * normScale * this.zExag;

      // Rotate around vertical Z axis (yaw), then tilt (pitch)
      const rx = nx * cy - ny * sy;
      const ry = nx * sy + ny * cy;
      const rz = nz;

      const cx = rx;
      const cyCam = ry * sp + rz * cp;
      const czCam = ry * cp - rz * sp + camDist;

      const invZ = focal / Math.max(0.25, czCam);
      return [screenCX + cx * invZ, screenCY - cyCam * invZ, czCam];
    };

    // Build visible cell list using exterior shell culling + adaptive LOD for large field models
    const flat = this._isFlatCoords(g);
    const nx = g.nx, ny = g.ny, nz = g.nz;
    const iLim = Math.min(nx, this.iMax);
    const jLim = Math.min(ny, this.jMax);
    const kStart = this.kFilter > 0 ? Math.min(nz - 1, this.kFilter - 1) : 0;
    const kEnd = this.kFilter > 0 ? kStart + 1 : nz;
    const totalSliceCells = iLim * jLim * (kEnd - kStart);

    // Choose adaptive horizontal/vertical stride for large models (> 15k cells) so orbit stays ~30-60 FPS
    let ijStep = 1;
    let kStep = 1;
    if (totalSliceCells > 200000) { ijStep = this._isDragging ? 4 : 3; kStep = this._isDragging ? 2 : 1; }
    else if (totalSliceCells > 50000) { ijStep = this._isDragging ? 3 : 2; }
    else if (totalSliceCells > 15000) { ijStep = this._isDragging ? 2 : 1; }

    const isVis = (i, j, k) => {
      if (i < 0 || i >= iLim || j < 0 || j >= jLim || k < kStart || k >= kEnd) return false;
      const idx = i + nx * (j + ny * k);
      if (!g.actnum[idx]) return false;
      const val = vals[idx];
      return val !== null && val !== undefined && Number.isFinite(val) && val >= cutVal;
    };

    const cullInterior = (this.explodePct === 0 && this.kFilter === 0 && totalSliceCells > 1200);
    const cells = [];
    const avgLayerDz = (b.zmax - b.zmin) / Math.max(1, nz) || 10.0;
    const explodeStep = (this.explodePct / 100) * avgLayerDz * 1.6;

    for (let k = kStart; k < kEnd; k += kStep) {
      const zShift = (k - 0.5 * (nz - 1)) * explodeStep;
      for (let j = 0; j < jLim; j += ijStep) {
        for (let i = 0; i < iLim; i += ijStep) {
          const c = i + nx * (j + ny * k);
          if (!g.actnum[c]) continue;
          const v = vals[c];
          if (v === null || v === undefined || !Number.isFinite(v) || v < cutVal) continue;

          // Exterior surface-shell culling: skip completely hidden interior cells
          if (cullInterior) {
            const onBorder = (
              i === 0 || i + ijStep >= iLim ||
              j === 0 || j + ijStep >= jLim ||
              k === kStart || k + kStep >= kEnd
            );
            if (
              !onBorder &&
              isVis(i - ijStep, j, k) && isVis(i + ijStep, j, k) &&
              isVis(i, j - ijStep, k) && isVis(i, j + ijStep, k) &&
              isVis(i, j, k - kStep) && isVis(i, j, k + kStep)
            ) {
              continue;
            }
          }

          let x, y, z, dx, dy, dz;
          if (flat) {
            const c3 = c * 3;
            x = g.centers[c3]; y = g.centers[c3 + 1]; z = g.centers[c3 + 2] + zShift;
            dx = g.sizes[c3] * ijStep; dy = g.sizes[c3 + 1] * ijStep; dz = g.sizes[c3 + 2] * kStep;
          } else {
            const cen = g.centers[c], sz = g.sizes[c];
            x = cen[0]; y = cen[1]; z = cen[2] + zShift;
            dx = sz[0] * ijStep; dy = sz[1] * ijStep; dz = sz[2] * kStep;
          }
          const pCen = project(x, y, z);
          cells.push({ c, v, x, y, z, dx, dy, dz, depth: pCen[2] });
        }
      }
    }

    // Sort farthest first
    cells.sort((a, bCell) => bCell.depth - a.depth);

    // Auto-suppress dark grid outlines on very dense models so colors stay crisp and fast
    const drawWire = this.wireframe && cells.length <= 2500;
    const recordHits = !this._isDragging && cells.length <= 15000;

    // 6 faces of a box: vertex indices & face brightness multiplier for 3D depth perception
    const FACES = [
      { idx: [0, 1, 2, 3], shade: 1.06 }, // Top (shallowest Z)
      { idx: [4, 7, 6, 5], shade: 0.62 }, // Bottom
      { idx: [0, 4, 5, 1], shade: 0.88 }, // South
      { idx: [2, 6, 7, 3], shade: 0.78 }, // North
      { idx: [1, 5, 6, 2], shade: 0.94 }, // East
      { idx: [3, 7, 4, 0], shade: 0.72 }, // West
    ];

    for (const cell of cells) {
      const padScale = drawWire ? 0.495 : 0.52;
      const hx = cell.dx * padScale;
      const hy = cell.dy * padScale;
      const hz = cell.dz * padScale;
      const x = cell.x, y = cell.y, z = cell.z;

      // 8 corners: 0..3 top (z - hz), 4..7 bottom (z + hz)
      const vtx = [
        project(x - hx, y - hy, z - hz),
        project(x + hx, y - hy, z - hz),
        project(x + hx, y + hy, z - hz),
        project(x - hx, y + hy, z - hz),
        project(x - hx, y - hy, z + hz),
        project(x + hx, y - hy, z + hz),
        project(x + hx, y + hy, z + hz),
        project(x - hx, y + hy, z + hz),
      ];

      const t = (cell.v - lo) / (hi - lo);
      const [br, bg, bb] = sampleColormap(this.colormap, t);
      const isSelected = cell.c === this.selectedCellIdx;

      // Draw only front-facing faces (positive 2D signed area in screen space)
      for (const f of FACES) {
        const p0 = vtx[f.idx[0]], p1 = vtx[f.idx[1]], p2 = vtx[f.idx[2]], p3 = vtx[f.idx[3]];
        const cross = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        if (cross >= 0) continue; // Back-face culling

        const r = Math.min(255, Math.round(br * f.shade));
        const gr = Math.min(255, Math.round(bg * f.shade));
        const bl = Math.min(255, Math.round(bb * f.shade));

        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.lineTo(p3[0], p3[1]);
        ctx.closePath();

        ctx.fillStyle = `rgb(${r},${gr},${bl})`;
        ctx.fill();

        if (drawWire || isSelected) {
          ctx.strokeStyle = isSelected ? "#ffffff" : "rgba(15,23,42,0.38)";
          ctx.lineWidth = (isSelected ? 2.2 : 0.7) * this.dpr;
          ctx.stroke();
        }

        if (recordHits) {
          this._hitPolys.push({
            cellIdx: cell.c,
            poly: [[p0[0], p0[1]], [p1[0], p1[1]], [p2[0], p2[1]], [p3[0], p3[1]]]
          });
        }
      }
    }

    // Draw 3D Wellbores, Perforations, and Floating Wellhead Labels
    if (this.showWells && g.wells && g.wells.length) {
      this._renderWells3D(ctx, g, project, b, avgLayerDz, explodeStep, flat);
    }

    // Draw compact LOD badge for large field models
    if (ijStep > 1 || cullInterior) {
      ctx.save();
      ctx.font = `${10.5 * this.dpr}px Consolas, monospace`;
      ctx.fillStyle = "rgba(148,163,184,0.85)";
      ctx.textAlign = "left";
      ctx.fillText(
        `Grid ${nx}×${ny}×${nz} (${(nx * ny * nz).toLocaleString()} cells) · Drawn ${cells.length.toLocaleString()} surface blocks${ijStep > 1 ? ` (LOD ${ijStep}×)` : ""}`,
        84 * this.dpr, H - 14 * this.dpr
      );
      ctx.restore();
    }

    // Draw compact 3D orientation triad in bottom-left
    this._drawAxisTriad(ctx, 44 * this.dpr, H - 44 * this.dpr, cy, sy, cp, sp);
  }

  _renderWells3D(ctx, g, project, b, avgLayerDz, explodeStep, flat) {
    const zSpan = Math.max(10, b.zmax - b.zmin);
    const stickUp = zSpan * 0.65; // Visible wellbore mast rising above reservoir top

    for (const w of g.wells) {
      const comps = (w.completions && w.completions.length)
        ? w.completions
        : [{ i: w.head_i, j: w.head_j, k: 0, status: "OPEN" }];

      // Compute top cell and deepest perforated cell in world coordinates
      const sortedComps = [...comps].sort((a, c2) => a.k - c2.k);
      const topCellIdx = w.head_i + g.nx * (w.head_j + g.ny * 0);
      const topCen = this._getCenter(g, topCellIdx, flat) || this._getCenter(g, 0, flat);
      const topSz = this._getSize(g, topCellIdx, flat) || [1, 1, 1];
      const topZShift = (0 - 0.5 * (g.nz - 1)) * explodeStep;

      const surfaceZ = (topCen[2] - topSz[2] * 0.5 + topZShift) - stickUp;
      const pSurface = project(topCen[0], topCen[1], surfaceZ);

      // Build polyline points from wellhead surface down through each completion center
      const pathPts = [pSurface];
      const perfPts = [];
      for (const cm of sortedComps) {
        const idx = cm.i + g.nx * (cm.j + g.ny * cm.k);
        const cen = this._getCenter(g, idx, flat);
        const sz = this._getSize(g, idx, flat);
        if (!cen) continue;
        const zShift = (cm.k - 0.5 * (g.nz - 1)) * explodeStep;
        const pTop = project(cen[0], cen[1], cen[2] - sz[2] * 0.45 + zShift);
        const pMid = project(cen[0], cen[1], cen[2] + zShift);
        const pBot = project(cen[0], cen[1], cen[2] + sz[2] * 0.45 + zShift);
        pathPts.push(pMid);
        perfPts.push({ pTop, pMid, pBot, k: cm.k + 1, status: cm.status });
      }
      if (perfPts.length) {
        pathPts.push(perfPts[perfPts.length - 1].pBot);
      }

      const isInj = w.well_type === "INJE";
      const mainColor = isInj ? "#38bdf8" : "#f97316";
      const glowColor = isInj ? "rgba(56,189,248,0.45)" : "rgba(249,115,22,0.45)";

      ctx.save();
      // Outer dark casing stroke for contrast against any colormap
      ctx.beginPath();
      ctx.moveTo(pathPts[0][0], pathPts[0][1]);
      for (let i = 1; i < pathPts.length; i++) ctx.lineTo(pathPts[i][0], pathPts[i][1]);
      ctx.strokeStyle = "rgba(15,23,42,0.92)";
      ctx.lineWidth = 5.4 * this.dpr;
      ctx.lineCap = "round";
      ctx.stroke();

      // Inner bright wellbore shaft
      ctx.beginPath();
      ctx.moveTo(pathPts[0][0], pathPts[0][1]);
      for (let i = 1; i < pathPts.length; i++) ctx.lineTo(pathPts[i][0], pathPts[i][1]);
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = 2.6 * this.dpr;
      ctx.stroke();

      // Perforation interval sleeves & glowing nodes
      for (const pf of perfPts) {
        ctx.beginPath();
        ctx.moveTo(pf.pTop[0], pf.pTop[1]);
        ctx.lineTo(pf.pBot[0], pf.pBot[1]);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 4.2 * this.dpr;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(pf.pMid[0], pf.pMid[1], 5.2 * this.dpr, 0, Math.PI * 2);
        ctx.fillStyle = glowColor;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(pf.pMid[0], pf.pMid[1], 3.2 * this.dpr, 0, Math.PI * 2);
        ctx.fillStyle = mainColor;
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.2 * this.dpr;
        ctx.stroke();
      }

      // Wellhead marker at top of mast
      const wx = pSurface[0], wy = pSurface[1];
      ctx.beginPath();
      ctx.arc(wx, wy, 5.5 * this.dpr, 0, Math.PI * 2);
      ctx.fillStyle = mainColor;
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.8 * this.dpr;
      ctx.stroke();

      // Floating label pill above wellhead
      const icon = isInj ? "▲" : "●";
      const sub = isInj ? `${w.fluid} INJ` : "PROD";
      const label = `${icon} ${w.name} (${sub})`;
      ctx.font = `bold ${11 * this.dpr}px Segoe UI, sans-serif`;
      const tw = ctx.measureText(label).width + 12 * this.dpr;
      const th = 18 * this.dpr;
      const bx = wx - tw / 2;
      const by = wy - th - 8 * this.dpr;

      ctx.fillStyle = "rgba(15,23,42,0.92)";
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 5 * this.dpr);
      ctx.fill();
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = 1.4 * this.dpr;
      ctx.stroke();

      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, wx, by + th / 2 + 0.5 * this.dpr);
      ctx.restore();
    }
  }

  _drawAxisTriad(ctx, ox, oy, cy, sy, cp, sp) {
    const L = 24 * this.dpr;
    const axes = [
      { label: "I (X)", dx: 1, dy: 0, dz: 0, color: "#f87171" },
      { label: "J (Y)", dx: 0, dy: 1, dz: 0, color: "#4ade80" },
      { label: "K (Z)", dx: 0, dy: 0, dz: -1, color: "#38bdf8" },
    ];
    ctx.font = `bold ${10 * this.dpr}px Consolas`;
    for (const a of axes) {
      const rx = a.dx * cy - a.dy * sy;
      const ry = a.dx * sy + a.dy * cy;
      const rz = a.dz;
      const sx = ox + rx * L;
      const sy2 = oy - (ry * sp + rz * cp) * L;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 2 * this.dpr;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(sx, sy2);
      ctx.stroke();
      ctx.fillStyle = a.color;
      ctx.fillText(a.label, sx + 4, sy2 + 3);
    }
  }
}

window.ReservoirViewer3D = ReservoirViewer3D;
