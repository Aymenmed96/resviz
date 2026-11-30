/**
 * ResViz Interactive 3D Corner-Point Grid (WebGL) & 2D Map Engine (Zero Dependencies).
 *
 * Features:
 *  - Hardware-accelerated WebGL 1.0 Corner-Point Grid (COORD + ZCORN) 3D renderer:
 *      * Exact 8-corner hexahedral geometry per cell (slanted pillars, faults, pinchouts, rotated UTM grids)
 *      * Automatic exposed-face & fault-throw extraction (full 1:1 resolution on 340k+ cell models at 60 FPS)
 *      * Hardware depth buffer + two-sided directional surface-normal lighting (handles LH & RH Petrel grids)
 *      * GPU wireframe overlay along true corner-point cell edges
 *      * GPU 1-pixel Color-ID picking for exact click-to-inspect across 340k+ cells
 *      * Seamless 2D Canvas fallback if WebGL is unavailable
 *  - Crisp 2D HUD Overlay synchronized to the exact 3D projection:
 *      * 3D Wellbores, Perforation sleeves, Floating Wellhead labels, Selected Cell highlight, Axis Triad
 *  - True Corner-Point 2D Layer Map (I-J):
 *      * Plots exact 4-corner real-world (X, Y) polygons preserving grid rotation, variable cell sizes & faults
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

// =========================================================================
// WebGL Shaders (Main Lit CPG Mesh, Wireframe Lines, and 24-bit ID Picking)
// =========================================================================

const VS_MESH = `
  attribute vec3 aPos;
  attribute vec3 aNorm;
  attribute vec3 aColor;

  uniform float uZExag;
  uniform vec2 uYaw;    // (cosYaw, sinYaw)
  uniform vec2 uPitch;  // (cosPitch, sinPitch)
  uniform float uCamDist;
  uniform float uFocal;
  uniform vec2 uScreenCenter;
  uniform vec2 uViewport;

  varying vec3 vColor;
  varying vec3 vCamNormal;

  void main() {
    vec3 p = vec3(aPos.x, aPos.y, aPos.z * uZExag);
    float rx = p.x * uYaw.x - p.y * uYaw.y;
    float ry = p.x * uYaw.y + p.y * uYaw.x;
    float rz = p.z;

    float cx = rx;
    float cyCam = ry * uPitch.y + rz * uPitch.x;
    float czCam = ry * uPitch.x - rz * uPitch.y + uCamDist;

    // Transform surface normal (inverse-transpose scaling on Z by 1/uZExag)
    vec3 n = normalize(vec3(aNorm.x, aNorm.y, aNorm.z / max(0.001, uZExag)));
    float nrx = n.x * uYaw.x - n.y * uYaw.y;
    float nry = n.x * uYaw.y + n.y * uYaw.x;
    float nrz = n.z;
    vCamNormal = normalize(vec3(nrx, nry * uPitch.y + nrz * uPitch.x, nry * uPitch.x - nrz * uPitch.y));
    vColor = aColor;

    float invZ = uFocal / max(0.08, czCam);
    float sx = uScreenCenter.x + cx * invZ;
    float sy = uScreenCenter.y - cyCam * invZ;

    float ndcX = (sx / uViewport.x) * 2.0 - 1.0;
    float ndcY = 1.0 - (sy / uViewport.y) * 2.0;

    // Perspective-correct clip-space depth mapping czCam in [0.05, 40.0] -> [-1, 1]
    float nearP = 0.05;
    float farP = 40.0;
    float zClip = ((farP + nearP) * czCam - 2.0 * farP * nearP) / (farP - nearP);
    float wClip = max(0.05, czCam);

    gl_Position = vec4(ndcX * wClip, ndcY * wClip, zClip, wClip);
  }
`;

const FS_MESH = `
  precision mediump float;
  varying vec3 vColor;
  varying vec3 vCamNormal;

  void main() {
    // Two-sided normal guarantees correct lighting for both LH and RH Petrel/ECLIPSE grids
    vec3 N = normalize(gl_FrontFacing ? vCamNormal : -vCamNormal);
    vec3 keyLight = normalize(vec3(0.35, 0.72, -0.60));
    vec3 fillLight = normalize(vec3(-0.55, -0.30, -0.78));
    float diff1 = max(0.0, dot(N, keyLight));
    float diff2 = max(0.0, dot(N, fillLight));
    float shade = 0.42 + 0.46 * diff1 + 0.22 * diff2;
    gl_FragColor = vec4(clamp(vColor * shade, 0.0, 1.0), 1.0);
  }
`;

const VS_WIRE = `
  attribute vec3 aPos;
  uniform float uZExag;
  uniform vec2 uYaw;
  uniform vec2 uPitch;
  uniform float uCamDist;
  uniform float uFocal;
  uniform vec2 uScreenCenter;
  uniform vec2 uViewport;

  void main() {
    vec3 p = vec3(aPos.x, aPos.y, aPos.z * uZExag);
    float rx = p.x * uYaw.x - p.y * uYaw.y;
    float ry = p.x * uYaw.y + p.y * uYaw.x;
    float rz = p.z;
    float cx = rx;
    float cyCam = ry * uPitch.y + rz * uPitch.x;
    float czCam = ry * uPitch.x - rz * uPitch.y + uCamDist;

    float invZ = uFocal / max(0.08, czCam);
    float sx = uScreenCenter.x + cx * invZ;
    float sy = uScreenCenter.y - cyCam * invZ;
    float ndcX = (sx / uViewport.x) * 2.0 - 1.0;
    float ndcY = 1.0 - (sy / uViewport.y) * 2.0;

    float nearP = 0.05;
    float farP = 40.0;
    // Slight depth bias toward camera so wireframe edges don't Z-fight
    float czBias = max(0.05, czCam - 0.0025);
    float zClip = ((farP + nearP) * czBias - 2.0 * farP * nearP) / (farP - nearP);
    float wClip = czBias;
    gl_Position = vec4(ndcX * wClip, ndcY * wClip, zClip, wClip);
  }
`;

const FS_WIRE = `
  precision mediump float;
  uniform vec4 uWireColor;
  void main() { gl_FragColor = uWireColor; }
`;

const VS_PICK = `
  attribute vec3 aPos;
  attribute vec3 aPickId;
  uniform float uZExag;
  uniform vec2 uYaw;
  uniform vec2 uPitch;
  uniform float uCamDist;
  uniform float uFocal;
  uniform vec2 uScreenCenter;
  uniform vec2 uViewport;
  varying vec3 vPickId;

  void main() {
    vec3 p = vec3(aPos.x, aPos.y, aPos.z * uZExag);
    float rx = p.x * uYaw.x - p.y * uYaw.y;
    float ry = p.x * uYaw.y + p.y * uYaw.x;
    float rz = p.z;
    float cx = rx;
    float cyCam = ry * uPitch.y + rz * uPitch.x;
    float czCam = ry * uPitch.x - rz * uPitch.y + uCamDist;
    float invZ = uFocal / max(0.08, czCam);
    float sx = uScreenCenter.x + cx * invZ;
    float sy = uScreenCenter.y - cyCam * invZ;
    float ndcX = (sx / uViewport.x) * 2.0 - 1.0;
    float ndcY = 1.0 - (sy / uViewport.y) * 2.0;
    float nearP = 0.05;
    float farP = 40.0;
    float zClip = ((farP + nearP) * czCam - 2.0 * farP * nearP) / (farP - nearP);
    float wClip = max(0.05, czCam);
    vPickId = aPickId;
    gl_Position = vec4(ndcX * wClip, ndcY * wClip, zClip, wClip);
  }
`;

const FS_PICK = `
  precision mediump float;
  varying vec3 vPickId;
  void main() { gl_FragColor = vec4(vPickId, 1.0); }
`;

// =========================================================================
// Corner-Point Grid Exact 8-Corner Evaluator
// =========================================================================

function evalCpgCorners(coord, zcorn, nx, ny, i, j, k, zShift, out8x3) {
  const nx1 = nx + 1;
  const nx2 = 2 * nx;
  const ls = 4 * nx * ny;
  const tb = (2 * k) * ls;
  const bb = (2 * k + 1) * ls;
  const r0 = (2 * j) * nx2 + 2 * i;
  const r1 = (2 * j + 1) * nx2 + 2 * i;

  const p0 = 6 * (i + nx1 * j);
  const p1 = p0 + 6;
  const p3 = 6 * (i + nx1 * (j + 1));
  const p2 = p3 + 6;

  // Unrolled zero-allocation pillar interpolation for all 8 corners (0..3 top, 4..7 bottom)
  let pb, zRaw, x1, y1, z1, dz, t;
  // Corner 0 (top i,j)
  pb = p0; zRaw = zcorn[tb + r0]; x1 = coord[pb]; y1 = coord[pb + 1]; z1 = coord[pb + 2]; dz = coord[pb + 5] - z1;
  t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[0] = x1 + t * (coord[pb + 3] - x1); out8x3[1] = y1 + t * (coord[pb + 4] - y1); out8x3[2] = zRaw + zShift;
  // Corner 4 (bot i,j)
  zRaw = zcorn[bb + r0]; t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[12] = x1 + t * (coord[pb + 3] - x1); out8x3[13] = y1 + t * (coord[pb + 4] - y1); out8x3[14] = zRaw + zShift;

  // Corner 1 (top i+1,j) & Corner 5 (bot i+1,j)
  pb = p1; zRaw = zcorn[tb + r0 + 1]; x1 = coord[pb]; y1 = coord[pb + 1]; z1 = coord[pb + 2]; dz = coord[pb + 5] - z1;
  t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[3] = x1 + t * (coord[pb + 3] - x1); out8x3[4] = y1 + t * (coord[pb + 4] - y1); out8x3[5] = zRaw + zShift;
  zRaw = zcorn[bb + r0 + 1]; t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[15] = x1 + t * (coord[pb + 3] - x1); out8x3[16] = y1 + t * (coord[pb + 4] - y1); out8x3[17] = zRaw + zShift;

  // Corner 2 (top i+1,j+1) & Corner 6 (bot i+1,j+1)
  pb = p2; zRaw = zcorn[tb + r1 + 1]; x1 = coord[pb]; y1 = coord[pb + 1]; z1 = coord[pb + 2]; dz = coord[pb + 5] - z1;
  t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[6] = x1 + t * (coord[pb + 3] - x1); out8x3[7] = y1 + t * (coord[pb + 4] - y1); out8x3[8] = zRaw + zShift;
  zRaw = zcorn[bb + r1 + 1]; t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[18] = x1 + t * (coord[pb + 3] - x1); out8x3[19] = y1 + t * (coord[pb + 4] - y1); out8x3[20] = zRaw + zShift;

  // Corner 3 (top i,j+1) & Corner 7 (bot i,j+1)
  pb = p3; zRaw = zcorn[tb + r1]; x1 = coord[pb]; y1 = coord[pb + 1]; z1 = coord[pb + 2]; dz = coord[pb + 5] - z1;
  t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[9] = x1 + t * (coord[pb + 3] - x1); out8x3[10] = y1 + t * (coord[pb + 4] - y1); out8x3[11] = zRaw + zShift;
  zRaw = zcorn[bb + r1]; t = (dz > 1e-7 || dz < -1e-7) ? (zRaw - z1) / dz : 0;
  out8x3[21] = x1 + t * (coord[pb + 3] - x1); out8x3[22] = y1 + t * (coord[pb + 4] - y1); out8x3[23] = zRaw + zShift;
}

// =========================================================================
// Main Viewer Class
// =========================================================================

class ReservoirViewer3D {
  constructor(canvas, colorbarCanvas, onSelectCell) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.cbCanvas = colorbarCanvas;
    this.onSelectCell = onSelectCell;

    // Position the 2D HUD canvas above a dedicated WebGL canvas inside .canvas-wrap
    this.canvas.style.position = "relative";
    this.canvas.style.zIndex = "2";
    this.glCanvas = document.createElement("canvas");
    this.glCanvas.style.position = "absolute";
    this.glCanvas.style.inset = "0";
    this.glCanvas.style.width = "100%";
    this.glCanvas.style.height = "100%";
    this.glCanvas.style.zIndex = "1";
    this.glCanvas.style.pointerEvents = "none";
    this.canvas.parentElement.insertBefore(this.glCanvas, this.canvas);

    this.gl = null;
    this._initWebGL();

    this.grid = null;
    this.propData = null;
    this._colormap = "turbo";
    this._invertColors = false;
    this.renderMode = "3d"; // "3d" | "2d_ij"
    this.wireframe = true;
    this.showWells = true;
    this._lockGlobalScale = true;

    // Camera state
    this.yaw = -0.68;
    this.pitch = 0.56;
    this.zoom = 1.15;
    this.panX = 0;
    this.panY = 0;

    // Geometry / Filter state (mesh-rebuilding properties use getters/setters to mark dirty)
    this.zExag = 12;
    this._explodePct = 0;
    this._iMax = 9999;
    this._jMax = 9999;
    this._kFilter = 0;
    this._cutMinPct = 0;

    this.selectedCellIdx = null;
    this._hitPolys = [];
    this._isDragging = false;

    // GPU mesh cache stats
    this._meshDirty = true;
    this._triVertCount = 0;
    this._wireVertCount = 0;
    this._exposedFaceCount = 0;
    this._faultFaceCount = 0;
    this._meshBuildMs = 0;

    this._bindEvents();
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  // Dirty-tracking accessors so camera drag / Z-Exag NEVER rebuilds the GPU mesh!
  get colormap() { return this._colormap; }
  set colormap(v) { if (this._colormap !== v) { this._colormap = v; this._meshDirty = true; } }

  get invertColors() { return this._invertColors; }
  set invertColors(v) {
    const b = Boolean(v);
    if (this._invertColors !== b) { this._invertColors = b; this._meshDirty = true; }
  }

  _sampleColor(t) {
    const u = Math.max(0, Math.min(1, t));
    return sampleColormap(this._colormap, this._invertColors ? (1 - u) : u);
  }

  get lockGlobalScale() { return this._lockGlobalScale; }
  set lockGlobalScale(v) { if (this._lockGlobalScale !== v) { this._lockGlobalScale = v; this._meshDirty = true; } }

  get explodePct() { return this._explodePct; }
  set explodePct(v) { if (this._explodePct !== v) { this._explodePct = v; this._meshDirty = true; } }

  get iMax() { return this._iMax; }
  set iMax(v) { if (this._iMax !== v) { this._iMax = v; this._meshDirty = true; } }

  get jMax() { return this._jMax; }
  set jMax(v) { if (this._jMax !== v) { this._jMax = v; this._meshDirty = true; } }

  get kFilter() { return this._kFilter; }
  set kFilter(v) { if (this._kFilter !== v) { this._kFilter = v; this._meshDirty = true; } }

  get cutMinPct() { return this._cutMinPct; }
  set cutMinPct(v) { if (this._cutMinPct !== v) { this._cutMinPct = v; this._meshDirty = true; } }

  _initWebGL() {
    try {
      const opts = { antialias: true, alpha: true, preserveDrawingBuffer: true };
      const gl = this.glCanvas.getContext("webgl", opts) || this.glCanvas.getContext("experimental-webgl", opts);
      if (!gl) return;
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          console.warn("WebGL shader error:", gl.getShaderInfoLog(sh));
          return null;
        }
        return sh;
      };
      const link = (vsSrc, fsSrc) => {
        const vs = compile(gl.VERTEX_SHADER, vsSrc);
        const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
        if (!vs || !fs) return null;
        const p = gl.createProgram();
        gl.attachShader(p, vs);
        gl.attachShader(p, fs);
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          console.warn("WebGL link error:", gl.getProgramInfoLog(p));
          return null;
        }
        return p;
      };

      const progMesh = link(VS_MESH, FS_MESH);
      const progWire = link(VS_WIRE, FS_WIRE);
      const progPick = link(VS_PICK, FS_PICK);
      if (!progMesh || !progWire || !progPick) return;

      this.gl = gl;
      this._glProg = { mesh: progMesh, wire: progWire, pick: progPick };
      this._glBuf = {
        pos: gl.createBuffer(),
        norm: gl.createBuffer(),
        col: gl.createBuffer(),
        pick: gl.createBuffer(),
        wire: gl.createBuffer()
      };

      const getUniforms = (p) => ({
        uZExag: gl.getUniformLocation(p, "uZExag"),
        uYaw: gl.getUniformLocation(p, "uYaw"),
        uPitch: gl.getUniformLocation(p, "uPitch"),
        uCamDist: gl.getUniformLocation(p, "uCamDist"),
        uFocal: gl.getUniformLocation(p, "uFocal"),
        uScreenCenter: gl.getUniformLocation(p, "uScreenCenter"),
        uViewport: gl.getUniformLocation(p, "uViewport"),
        uWireColor: gl.getUniformLocation(p, "uWireColor")
      });
      this._glUni = {
        mesh: getUniforms(progMesh),
        wire: getUniforms(progWire),
        pick: getUniforms(progPick)
      };
      this._glAttr = {
        meshPos: gl.getAttribLocation(progMesh, "aPos"),
        meshNorm: gl.getAttribLocation(progMesh, "aNorm"),
        meshCol: gl.getAttribLocation(progMesh, "aColor"),
        wirePos: gl.getAttribLocation(progWire, "aPos"),
        pickPos: gl.getAttribLocation(progPick, "aPos"),
        pickId: gl.getAttribLocation(progPick, "aPickId")
      };
    } catch (ex) {
      console.warn("WebGL init skipped, falling back to 2D Canvas:", ex);
      this.gl = null;
    }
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
    const W = Math.max(300, Math.floor(rect.width * dpr));
    const H = Math.max(300, Math.floor(rect.height * dpr));
    this.canvas.width = W;
    this.canvas.height = H;
    this.glCanvas.width = W;
    this.glCanvas.height = H;
    this.dpr = dpr;
    this.render();
  }

  setGrid(grid) {
    this.grid = grid;
    this.propData = null; // Never leak stale property values from a previous case
    this._iMax = grid.nx;
    this._jMax = grid.ny;
    this._kFilter = 0;
    this.selectedCellIdx = null;
    this._meshDirty = true;
    this.resetCamera();
  }

  setProperty(propData) {
    this.propData = propData;
    this._meshDirty = true;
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
        if (moved && !this.gl) this.render();
      }
    });

    this.canvas.addEventListener("wheel", e => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.zoom = Math.max(0.2, Math.min(12.0, this.zoom * factor));
      this.render();
    }, { passive: false });

    this.canvas.addEventListener("click", e => {
      if (moved || !this.grid || !this.propData) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left) * this.dpr;
      const my = (e.clientY - rect.top) * this.dpr;
      const hit = (this.renderMode === "3d" && this.gl && this._triVertCount > 0)
        ? this._pickCellWebGL(mx, my)
        : this._pickCell2D(mx, my);
      if (hit !== null) {
        this.selectedCellIdx = hit;
        this.render();
        if (this.onSelectCell) this.onSelectCell(hit);
      }
    });
  }

  _pickCell2D(px, py) {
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
      const [r, g, b] = this._sampleColor(t);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, y, w, 1);
    }
    const [lo, hi] = this.getScaleBounds();
    const fmt = v => Math.abs(v) >= 100 ? v.toFixed(1) : (Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));
    const elMax = document.getElementById("cbMax");
    const elMid = document.getElementById("cbMid");
    const elMin = document.getElementById("cbMin");
    if (elMax) elMax.textContent = fmt(hi);
    if (elMid) elMid.textContent = fmt(0.5 * (lo + hi));
    if (elMin) elMin.textContent = fmt(lo);
  }

  /**
   * Composite the live WebGL 3D scene + 2D HUD (wells/labels/triad) + Colorbar + Title
   * onto an offscreen 2D canvas. When targetWidth > 0, natively re-renders WebGL & 2D HUD
   * at true HD/2K resolution (scaling DPR proportionally) so exported PNGs & GIFs are razor-sharp!
   */
  captureCompositeCanvas(titleText = "", subtitleText = "", targetWidth = 0) {
    const origW = this.canvas.width;
    const origH = this.canvas.height;
    const origDpr = this.dpr || 1;
    const aspect = origH / Math.max(1, origW);

    let W = origW, H = origH;
    let resized = false;
    if (targetWidth > 0 && Math.abs(targetWidth - origW) > 8) {
      W = Math.round(targetWidth);
      H = Math.max(200, Math.round(W * aspect));
      this.canvas.width = W;
      this.canvas.height = H;
      this.glCanvas.width = W;
      this.glCanvas.height = H;
      this.dpr = origDpr * (W / Math.max(1, origW));
      resized = true;
    }

    this.render();

    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const ctx = out.getContext("2d");

    const cs = getComputedStyle(document.body);
    const bgCol = cs.getPropertyValue("--canvas-bg").trim() || "#090d16";
    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, W, H);

    // 1. Native HD WebGL 3D layer (if in 3D mode)
    if (this.renderMode === "3d" && this.gl && this.glCanvas.style.display !== "none") {
      ctx.drawImage(this.glCanvas, 0, 0, W, H);
    }
    // 2. Native HD 2D HUD layer (wells, perforation markers, labels, triad, or 2D map)
    ctx.drawImage(this.canvas, 0, 0, W, H);

    // Restore live viewport dimensions immediately
    if (resized) {
      this.canvas.width = origW;
      this.canvas.height = origH;
      this.glCanvas.width = origW;
      this.glCanvas.height = origH;
      this.dpr = origDpr;
      this.render();
    }

    const uiScale = W / 960;

    // 3. Title & timestep pill (top-left)
    if (titleText || subtitleText) {
      const fSize = Math.max(13, Math.round(15 * uiScale));
      const subSize = Math.max(11, Math.round(12.5 * uiScale));
      const padX = Math.round(14 * uiScale);
      const padY = Math.round(10 * uiScale);
      ctx.save();
      ctx.font = `bold ${fSize}px Segoe UI, Arial, sans-serif`;
      const tw1 = titleText ? ctx.measureText(titleText).width : 0;
      ctx.font = `${subSize}px Consolas, monospace`;
      const tw2 = subtitleText ? ctx.measureText(subtitleText).width : 0;
      const boxW = Math.max(tw1, tw2) + padX * 2;
      const boxH = (titleText && subtitleText) ? (fSize + subSize + padY * 2 + 6) : (fSize + padY * 2);
      const m = Math.round(16 * uiScale);
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.beginPath();
      ctx.roundRect(m, m, boxW, boxH, Math.round(7 * uiScale));
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.38)";
      ctx.lineWidth = Math.max(1, uiScale);
      ctx.stroke();

      let ty = m + padY + fSize * 0.85;
      if (titleText) {
        ctx.fillStyle = "#f8fafc";
        ctx.font = `bold ${fSize}px Segoe UI, Arial, sans-serif`;
        ctx.textAlign = "left";
        ctx.fillText(titleText, m + padX, ty);
        ty += subSize + 6;
      }
      if (subtitleText) {
        ctx.fillStyle = "#38bdf8";
        ctx.font = `${subSize}px Consolas, monospace`;
        ctx.textAlign = "left";
        ctx.fillText(subtitleText, m + padX, ty);
      }
      ctx.restore();
    }

    // 4. Right-edge crisp HD Colorbar card (with Min / Mid / Max & current colormap / swap state)
    if (this.propData) {
      const cbW = Math.max(84, Math.round(96 * uiScale));
      const cbH = Math.min(H - Math.round(36 * uiScale), Math.max(200, Math.round(H * 0.72)));
      const cbX = W - cbW - Math.round(16 * uiScale);
      const cbY = Math.round((H - cbH) * 0.5);
      const barW = Math.max(16, Math.round(19 * uiScale));
      const barX = cbX + Math.round(12 * uiScale);
      const barTop = cbY + Math.round(28 * uiScale);
      const barH = cbH - Math.round(42 * uiScale);

      ctx.save();
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.beginPath();
      ctx.roundRect(cbX, cbY, cbW, cbH, Math.round(8 * uiScale));
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 163, 184, 0.34)";
      ctx.lineWidth = Math.max(1, uiScale);
      ctx.stroke();

      for (let y = 0; y < barH; y++) {
        const t = 1 - y / Math.max(1, barH - 1);
        const [r, g, b] = this._sampleColor(t);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(barX, barTop + y, barW, 1.5);
      }
      ctx.strokeStyle = "rgba(255,255,255,0.25)";
      ctx.strokeRect(barX, barTop, barW, barH);

      const [lo, hi] = this.getScaleBounds();
      const fmt = v => Math.abs(v) >= 100 ? v.toFixed(1) : (Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));
      const lblFont = Math.max(10.5, Math.round(11.5 * uiScale));
      ctx.fillStyle = "#f8fafc";
      ctx.font = `bold ${lblFont}px Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.fillText(this.propData.name || "", cbX + cbW * 0.5, cbY + Math.round(18 * uiScale));

      ctx.font = `${lblFont}px Consolas, monospace`;
      ctx.textAlign = "left";
      const tx = barX + barW + Math.round(7 * uiScale);
      ctx.fillText(fmt(hi), tx, barTop + lblFont * 0.85);
      ctx.fillText(fmt(0.5 * (lo + hi)), tx, barTop + barH * 0.5 + lblFont * 0.35);
      ctx.fillText(fmt(lo), tx, barTop + barH);
      ctx.restore();
    }

    return out;
  }

  exportPng(titleText = "", subtitleText = "", filename = "resviz_3d.png") {
    // Super-sample natively to crisp 2K HD (>= 1920px wide)
    const targetW = Math.max(1920, this.canvas.width * 2);
    const out = this.captureCompositeCanvas(titleText, subtitleText, targetW);
    out.toBlob(blob => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    }, "image/png");
  }

  _getCameraParams(W, H) {
    const b = this.grid.bounds;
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
    return { cx0, cy0, cz0, normScale, cy, sy, cp, sp, camDist, focal, screenCX, screenCY };
  }

  _makeProjector(cam) {
    const { cx0, cy0, cz0, normScale, cy, sy, cp, sp, camDist, focal, screenCX, screenCY } = cam;
    const zExag = this.zExag;
    return (wx, wy, wz) => {
      const nx = (wx - cx0) * normScale;
      const ny = (wy - cy0) * normScale;
      const nz = -(wz - cz0) * normScale * zExag;
      const rx = nx * cy - ny * sy;
      const ry = nx * sy + ny * cy;
      const rz = nz;
      const cx = rx;
      const cyCam = ry * sp + rz * cp;
      const czCam = ry * cp - rz * sp + camDist;
      const invZ = focal / Math.max(0.08, czCam);
      return [screenCX + cx * invZ, screenCY - cyCam * invZ, czCam];
    };
  }

  render() {
    const ctx = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);
    this._hitPolys = [];

    if (!this.grid || !this.propData) {
      if (this.gl) {
        this.glCanvas.style.display = "none";
      }
      ctx.fillStyle = "#94a3b8";
      ctx.font = `${14 * this.dpr}px Segoe UI`;
      ctx.textAlign = "center";
      ctx.fillText("Load an ECLIPSE or INTERSECT case with .EGRID/.INIT/.UNRST to render 3D reservoir", W / 2, H / 2);
      return;
    }

    if (this.renderMode === "2d_ij") {
      this.glCanvas.style.display = "none";
      this._render2DLayerMap(ctx, W, H);
    } else if (this.gl) {
      this.glCanvas.style.display = "block";
      this._render3DWebGL(ctx, W, H);
    } else {
      this.glCanvas.style.display = "none";
      this._render3DFallback2D(ctx, W, H);
    }
  }

  // =========================================================================
  // WebGL Corner-Point Grid Mesh Builder (Exact COORD + ZCORN + Fault Faces)
  // =========================================================================

  _rebuildWebGLMesh() {
    const t0 = performance.now();
    const gl = this.gl;
    const g = this.grid;
    const vals = this.propData.values;
    const [lo, hi] = this.getScaleBounds();
    const invSpan = 1.0 / Math.max(1e-12, hi - lo);
    const cutVal = this._cutMinPct <= 0 ? -Infinity : (lo + (this._cutMinPct / 100) * (hi - lo));

    const nx = g.nx, ny = g.ny, nz = g.nz;
    const ncells = nx * ny * nz;
    const iLim = Math.min(nx, this._iMax);
    const jLim = Math.min(ny, this._jMax);
    const kStart = this._kFilter > 0 ? Math.min(nz - 1, this._kFilter - 1) : 0;
    const kEnd = this._kFilter > 0 ? kStart + 1 : nz;

    const b = g.bounds;
    const cx0 = 0.5 * (b.xmin + b.xmax);
    const cy0 = 0.5 * (b.ymin + b.ymax);
    const cz0 = 0.5 * (b.zmin + b.zmax);
    const spanXY = Math.max(1e-3, Math.max(b.xmax - b.xmin, b.ymax - b.ymin));
    const normScale = 2.0 / spanXY;
    const avgLayerDz = (b.zmax - b.zmin) / Math.max(1, nz) || 10.0;
    const explodeStep = (this._explodePct / 100) * avgLayerDz * 1.6;
    const isCpg = !!(g.is_corner_point && g.coord && g.zcorn && g.zcorn.length === 8 * ncells);
    const flat = this._isFlatCoords(g);

    // 1. Visibility bitmask across active slice
    const vis = new Uint8Array(ncells);
    for (let k = kStart; k < kEnd; k++) {
      for (let j = 0; j < jLim; j++) {
        const rowOff = nx * (j + ny * k);
        for (let i = 0; i < iLim; i++) {
          const c = i + rowOff;
          if (!g.actnum[c]) continue;
          const v = vals[c];
          if (v !== null && v !== undefined && Number.isFinite(v) && v >= cutVal) vis[c] = 1;
        }
      }
    }

    // Dynamic growable typed buffers for GPU upload
    let capVerts = Math.min(180000, Math.max(6000, iLim * jLim * 12));
    let posArr = new Float32Array(capVerts * 3);
    let normArr = new Float32Array(capVerts * 3);
    let colArr = new Uint8Array(capVerts * 3);
    let pickArr = new Uint8Array(capVerts * 3);
    let vCount = 0;

    let wireCap = Math.min(180000, capVerts * 2);
    let wireArr = new Float32Array(wireCap * 3);
    let wCount = 0;
    const maxWireFaces = 45000;
    const maxTotalFaces = 450000; // Safety ceiling (~2.7M verts / ~80MB GPU) for multi-million-cell fields

    const ensureTriCap = (addVerts) => {
      if (vCount + addVerts <= capVerts) return;
      capVerts = Math.max(capVerts * 2, vCount + addVerts + 16384);
      const np = new Float32Array(capVerts * 3); np.set(posArr); posArr = np;
      const nn = new Float32Array(capVerts * 3); nn.set(normArr); normArr = nn;
      const nc = new Uint8Array(capVerts * 3); nc.set(colArr); colArr = nc;
      const nk = new Uint8Array(capVerts * 3); nk.set(pickArr); pickArr = nk;
    };
    const ensureWireCap = (addVerts) => {
      if (wCount + addVerts <= wireCap) return;
      wireCap = Math.max(wireCap * 2, wCount + addVerts + 16384);
      const nw = new Float32Array(wireCap * 3); nw.set(wireArr); wireArr = nw;
    };

    // 6 face definitions on 8 corners (0..3 top: 00,10,11,01; 4..7 bottom: 00,10,11,01)
    const FACE_QUAD = [
      [0, 1, 2, 3], // 0: Top (k-1)
      [4, 7, 6, 5], // 1: Bottom (k+1)
      [0, 3, 7, 4], // 2: I- (i-1)
      [1, 5, 6, 2], // 3: I+ (i+1)
      [0, 4, 5, 1], // 4: J- (j-1)
      [3, 2, 6, 7], // 5: J+ (j+1)
    ];

    const coord = g.coord;
    const zcorn = g.zcorn;
    const nx2 = 2 * nx;
    const ls = 4 * nx * ny;
    const faultTol = Math.max(0.2, avgLayerDz * 0.04);
    const cornersWorld = new Float32Array(24);
    const cornersNorm = new Float32Array(24);
    let exposedFaces = 0;
    let faultFaces = 0;

    // Helper: detect vertical fault throw / split nodes between adjacent corner-point cells
    const hasZSplit = (i, j, k, faceIdx) => {
      if (!isCpg) return false;
      const tb = (2 * k) * ls, bb = (2 * k + 1) * ls;
      const r0 = (2 * j) * nx2 + 2 * i, r1 = (2 * j + 1) * nx2 + 2 * i;
      if (faceIdx === 0) { // Top vs (k-1) bottom
        const nb = (2 * (k - 1) + 1) * ls;
        return Math.abs(zcorn[tb + r0] - zcorn[nb + r0]) > faultTol ||
               Math.abs(zcorn[tb + r0 + 1] - zcorn[nb + r0 + 1]) > faultTol ||
               Math.abs(zcorn[tb + r1 + 1] - zcorn[nb + r1 + 1]) > faultTol ||
               Math.abs(zcorn[tb + r1] - zcorn[nb + r1]) > faultTol;
      }
      if (faceIdx === 1) { // Bottom vs (k+1) top
        const nt = (2 * (k + 1)) * ls;
        return Math.abs(zcorn[bb + r0] - zcorn[nt + r0]) > faultTol ||
               Math.abs(zcorn[bb + r0 + 1] - zcorn[nt + r0 + 1]) > faultTol ||
               Math.abs(zcorn[bb + r1 + 1] - zcorn[nt + r1 + 1]) > faultTol ||
               Math.abs(zcorn[bb + r1] - zcorn[nt + r1]) > faultTol;
      }
      if (faceIdx === 2) { // I- (corners 0,3,4,7) vs (i-1) I+ (corners 1,2,5,6)
        const nr0 = r0 - 2, nr1 = r1 - 2;
        return Math.abs(zcorn[tb + r0] - zcorn[tb + nr0 + 1]) > faultTol ||
               Math.abs(zcorn[tb + r1] - zcorn[tb + nr1 + 1]) > faultTol ||
               Math.abs(zcorn[bb + r0] - zcorn[bb + nr0 + 1]) > faultTol ||
               Math.abs(zcorn[bb + r1] - zcorn[bb + nr1 + 1]) > faultTol;
      }
      if (faceIdx === 3) { // I+ (corners 1,2,5,6) vs (i+1) I- (corners 0,3,4,7)
        const nr0 = r0 + 2, nr1 = r1 + 2;
        return Math.abs(zcorn[tb + r0 + 1] - zcorn[tb + nr0]) > faultTol ||
               Math.abs(zcorn[tb + r1 + 1] - zcorn[tb + nr1]) > faultTol ||
               Math.abs(zcorn[bb + r0 + 1] - zcorn[bb + nr0]) > faultTol ||
               Math.abs(zcorn[bb + r1 + 1] - zcorn[bb + nr1]) > faultTol;
      }
      if (faceIdx === 4) { // J- (corners 0,1,4,5) vs (j-1) J+ (corners 3,2,7,6)
        const nr1 = (2 * (j - 1) + 1) * nx2 + 2 * i;
        return Math.abs(zcorn[tb + r0] - zcorn[tb + nr1]) > faultTol ||
               Math.abs(zcorn[tb + r0 + 1] - zcorn[tb + nr1 + 1]) > faultTol ||
               Math.abs(zcorn[bb + r0] - zcorn[bb + nr1]) > faultTol ||
               Math.abs(zcorn[bb + r0 + 1] - zcorn[bb + nr1 + 1]) > faultTol;
      }
      if (faceIdx === 5) { // J+ (corners 3,2,7,6) vs (j+1) J- (corners 0,1,4,5)
        const nr0 = (2 * (j + 1)) * nx2 + 2 * i;
        return Math.abs(zcorn[tb + r1] - zcorn[tb + nr0]) > faultTol ||
               Math.abs(zcorn[tb + r1 + 1] - zcorn[tb + nr0 + 1]) > faultTol ||
               Math.abs(zcorn[bb + r1] - zcorn[bb + nr0]) > faultTol ||
               Math.abs(zcorn[bb + r1 + 1] - zcorn[bb + nr0 + 1]) > faultTol;
      }
      return false;
    };

    const explodeActive = this._explodePct > 0;
    const layerStride = nx * ny;

    for (let k = kStart; k < kEnd; k++) {
      const zShift = (k - 0.5 * (nz - 1)) * explodeStep;
      for (let j = 0; j < jLim; j++) {
        const rowOff = nx * (j + ny * k);
        for (let i = 0; i < iLim; i++) {
          const c = i + rowOff;
          if (!vis[c]) continue;

          // Determine which of the 6 faces are exposed (boundary, inactive neighbor, explode, or fault throw)
          let mask = 0;
          if (k === kStart || explodeActive || !vis[c - layerStride] || hasZSplit(i, j, k, 0)) mask |= 1;
          if (k === kEnd - 1 || explodeActive || !vis[c + layerStride] || hasZSplit(i, j, k, 1)) mask |= 2;
          if (i === 0 || !vis[c - 1]) mask |= 4;
          else if (hasZSplit(i, j, k, 2)) { mask |= 4; faultFaces++; }
          if (i === iLim - 1 || !vis[c + 1]) mask |= 8;
          else if (hasZSplit(i, j, k, 3)) { mask |= 8; faultFaces++; }
          if (j === 0 || !vis[c - nx]) mask |= 16;
          else if (hasZSplit(i, j, k, 4)) { mask |= 16; faultFaces++; }
          if (j === jLim - 1 || !vis[c + nx]) mask |= 32;
          else if (hasZSplit(i, j, k, 5)) { mask |= 32; faultFaces++; }

          if (mask === 0) continue;

          // Compute exact 8 corners in normalized world coordinates (Z without uZExag)
          if (isCpg) {
            evalCpgCorners(coord, zcorn, nx, ny, i, j, k, zShift, cornersWorld);
            for (let q = 0; q < 8; q++) {
              const o = q * 3;
              cornersNorm[o] = (cornersWorld[o] - cx0) * normScale;
              cornersNorm[o + 1] = (cornersWorld[o + 1] - cy0) * normScale;
              cornersNorm[o + 2] = -(cornersWorld[o + 2] - cz0) * normScale;
            }
          } else {
            const cen = this._getCenter(g, c, flat);
            const sz = this._getSize(g, c, flat);
            const x = cen[0], y = cen[1], z = cen[2] + zShift;
            const hx = sz[0] * 0.5, hy = sz[1] * 0.5, hz = sz[2] * 0.5;
            const pts = [
              [x - hx, y - hy, z - hz], [x + hx, y - hy, z - hz], [x + hx, y + hy, z - hz], [x - hx, y + hy, z - hz],
              [x - hx, y - hy, z + hz], [x + hx, y - hy, z + hz], [x + hx, y + hy, z + hz], [x - hx, y + hy, z + hz]
            ];
            for (let q = 0; q < 8; q++) {
              const o = q * 3;
              cornersNorm[o] = (pts[q][0] - cx0) * normScale;
              cornersNorm[o + 1] = (pts[q][1] - cy0) * normScale;
              cornersNorm[o + 2] = -(pts[q][2] - cz0) * normScale;
            }
          }

          const t = (vals[c] - lo) * invSpan;
          const [cr, cg, cb] = this._sampleColor(t);
          const pid = c + 1;
          const pr = pid & 255, pg = (pid >> 8) & 255, pb = (pid >> 16) & 255;

          for (let f = 0; f < 6; f++) {
            if ((mask & (1 << f)) === 0) continue;
            const q = FACE_QUAD[f];
            const ia = q[0] * 3, ib = q[1] * 3, ic = q[2] * 3, id = q[3] * 3;
            const ax = cornersNorm[ia], ay = cornersNorm[ia + 1], az = cornersNorm[ia + 2];
            const bx = cornersNorm[ib], by = cornersNorm[ib + 1], bz = cornersNorm[ib + 2];
            const cx = cornersNorm[ic], cy2 = cornersNorm[ic + 1], cz = cornersNorm[ic + 2];
            const dx = cornersNorm[id], dy = cornersNorm[id + 1], dz = cornersNorm[id + 2];

            // Compute quad normal from both triangles (robust for pinched-out cells)
            const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
            const e2x = cx - ax, e2y = cy2 - ay, e2z = cz - az;
            const e3x = dx - ax, e3y = dy - ay, e3z = dz - az;
            let nxv = (e1y * e2z - e1z * e2y) + (e2y * e3z - e2z * e3y);
            let nyv = (e1z * e2x - e1x * e2z) + (e2z * e3x - e2x * e3z);
            let nzv = (e1x * e2y - e1y * e2x) + (e2x * e3y - e2y * e3x);
            const nLen = Math.hypot(nxv, nyv, nzv);
            if (nLen < 1e-11) continue; // Degenerate zero-area pinched face
            nxv /= nLen; nyv /= nLen; nzv /= nLen;

            if (exposedFaces >= maxTotalFaces) break;
            ensureTriCap(6);
            let pOff = vCount * 3;
            posArr[pOff] = ax; posArr[pOff + 1] = ay; posArr[pOff + 2] = az;
            posArr[pOff + 3] = bx; posArr[pOff + 4] = by; posArr[pOff + 5] = bz;
            posArr[pOff + 6] = cx; posArr[pOff + 7] = cy2; posArr[pOff + 8] = cz;
            posArr[pOff + 9] = ax; posArr[pOff + 10] = ay; posArr[pOff + 11] = az;
            posArr[pOff + 12] = cx; posArr[pOff + 13] = cy2; posArr[pOff + 14] = cz;
            posArr[pOff + 15] = dx; posArr[pOff + 16] = dy; posArr[pOff + 17] = dz;
            for (let m = 0; m < 18; m += 3) {
              normArr[pOff + m] = nxv; normArr[pOff + m + 1] = nyv; normArr[pOff + m + 2] = nzv;
              colArr[pOff + m] = cr; colArr[pOff + m + 1] = cg; colArr[pOff + m + 2] = cb;
              pickArr[pOff + m] = pr; pickArr[pOff + m + 1] = pg; pickArr[pOff + m + 2] = pb;
            }
            vCount += 6;
            exposedFaces++;

            // Collect face outline edges for optional GPU Grid Lines wireframe
            if (exposedFaces <= maxWireFaces) {
              ensureWireCap(8);
              const wo = wCount * 3;
              wireArr[wo] = ax; wireArr[wo + 1] = ay; wireArr[wo + 2] = az;
              wireArr[wo + 3] = bx; wireArr[wo + 4] = by; wireArr[wo + 5] = bz;
              wireArr[wo + 6] = bx; wireArr[wo + 7] = by; wireArr[wo + 8] = bz;
              wireArr[wo + 9] = cx; wireArr[wo + 10] = cy2; wireArr[wo + 11] = cz;
              wireArr[wo + 12] = cx; wireArr[wo + 13] = cy2; wireArr[wo + 14] = cz;
              wireArr[wo + 15] = dx; wireArr[wo + 16] = dy; wireArr[wo + 17] = dz;
              wireArr[wo + 18] = dx; wireArr[wo + 19] = dy; wireArr[wo + 20] = dz;
              wireArr[wo + 21] = ax; wireArr[wo + 22] = ay; wireArr[wo + 23] = az;
              wCount += 8;
            }
          }
        }
      }
    }

    // Upload tightly-sliced arrays to GPU VBOs
    gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.pos);
    gl.bufferData(gl.ARRAY_BUFFER, posArr.subarray(0, vCount * 3), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.norm);
    gl.bufferData(gl.ARRAY_BUFFER, normArr.subarray(0, vCount * 3), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.col);
    gl.bufferData(gl.ARRAY_BUFFER, colArr.subarray(0, vCount * 3), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.pick);
    gl.bufferData(gl.ARRAY_BUFFER, pickArr.subarray(0, vCount * 3), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.wire);
    gl.bufferData(gl.ARRAY_BUFFER, wireArr.subarray(0, wCount * 3), gl.STATIC_DRAW);

    this._triVertCount = vCount;
    this._wireVertCount = wCount;
    this._exposedFaceCount = exposedFaces;
    this._faultFaceCount = faultFaces;
    this._meshBuildMs = Math.round(performance.now() - t0);
    this._meshDirty = false;
  }

  _bindCameraUniforms(u, cam, W, H) {
    const gl = this.gl;
    gl.uniform1f(u.uZExag, this.zExag);
    gl.uniform2f(u.uYaw, cam.cy, cam.sy);
    gl.uniform2f(u.uPitch, cam.cp, cam.sp);
    gl.uniform1f(u.uCamDist, cam.camDist);
    gl.uniform1f(u.uFocal, cam.focal);
    gl.uniform2f(u.uScreenCenter, cam.screenCX, cam.screenCY);
    gl.uniform2f(u.uViewport, W, H);
  }

  _render3DWebGL(ctx, W, H) {
    const gl = this.gl;
    const g = this.grid;
    if (this._meshDirty) this._rebuildWebGLMesh();

    const cam = this._getCameraParams(W, H);
    const project = this._makeProjector(cam);

    gl.viewport(0, 0, W, H);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (this._triVertCount > 0) {
      // 1. Draw solid directional-lit Corner-Point Grid faces
      gl.useProgram(this._glProg.mesh);
      this._bindCameraUniforms(this._glUni.mesh, cam, W, H);

      gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.pos);
      gl.enableVertexAttribArray(this._glAttr.meshPos);
      gl.vertexAttribPointer(this._glAttr.meshPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.norm);
      gl.enableVertexAttribArray(this._glAttr.meshNorm);
      gl.vertexAttribPointer(this._glAttr.meshNorm, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.col);
      gl.enableVertexAttribArray(this._glAttr.meshCol);
      gl.vertexAttribPointer(this._glAttr.meshCol, 3, gl.UNSIGNED_BYTE, true, 0, 0);

      gl.drawArrays(gl.TRIANGLES, 0, this._triVertCount);

      gl.disableVertexAttribArray(this._glAttr.meshNorm);
      gl.disableVertexAttribArray(this._glAttr.meshCol);

      // 2. Optional GPU Wireframe along true Corner-Point edges
      if (this.wireframe && this._wireVertCount > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this._glProg.wire);
        this._bindCameraUniforms(this._glUni.wire, cam, W, H);
        // Subtle alpha on huge grids so cell colors stay vivid while faults/edges pop
        const wireAlpha = this._exposedFaceCount > 20000 ? 0.16 : 0.36;
        gl.uniform4f(this._glUni.wire.uWireColor, 0.05, 0.09, 0.16, wireAlpha);

        gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.wire);
        gl.enableVertexAttribArray(this._glAttr.wirePos);
        gl.vertexAttribPointer(this._glAttr.wirePos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINES, 0, this._wireVertCount);
        gl.disable(gl.BLEND);
      }
    }

    // 3. Draw crisp 2D HUD overlays: Selected Cell highlight, 3D Wells, Grid Stats, Orientation Triad
    const flat = this._isFlatCoords(g);
    const avgLayerDz = (g.bounds.zmax - g.bounds.zmin) / Math.max(1, g.nz) || 10.0;
    const explodeStep = (this._explodePct / 100) * avgLayerDz * 1.6;

    if (this.selectedCellIdx !== null) {
      this._drawSelectedCellHighlight(ctx, g, this.selectedCellIdx, project, explodeStep, flat);
    }

    if (this.showWells && g.wells && g.wells.length) {
      this._renderWells3D(ctx, g, project, g.bounds, avgLayerDz, explodeStep, flat);
    }

    // Corner-Point Grid telemetry footer
    ctx.save();
    ctx.font = `${10.5 * this.dpr}px Consolas, monospace`;
    ctx.fillStyle = "rgba(148,163,184,0.88)";
    ctx.textAlign = "left";
    const gridKind = g.is_corner_point ? "Corner-Point Grid (WebGL 1:1)" : "Structured Grid (WebGL)";
    const faultTxt = this._faultFaceCount > 0 ? ` · ${this._faultFaceCount.toLocaleString()} fault faces` : "";
    ctx.fillText(
      `${gridKind} · ${g.nx}×${g.ny}×${g.nz} (${(g.nx * g.ny * g.nz).toLocaleString()} cells) · ${this._exposedFaceCount.toLocaleString()} faces${faultTxt}`,
      84 * this.dpr, H - 14 * this.dpr
    );
    ctx.restore();

    this._drawAxisTriad(ctx, 44 * this.dpr, H - 44 * this.dpr, cam.cy, cam.sy, cam.cp, cam.sp);
  }

  _pickCellWebGL(mx, my) {
    const gl = this.gl;
    const W = this.canvas.width, H = this.canvas.height;
    const px = Math.max(0, Math.min(W - 1, Math.round(mx)));
    const py = Math.max(0, Math.min(H - 1, H - 1 - Math.round(my)));
    const cam = this._getCameraParams(W, H);

    gl.viewport(0, 0, W, H);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(px, py, 1, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(this._glProg.pick);
    this._bindCameraUniforms(this._glUni.pick, cam, W, H);

    gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.pos);
    gl.enableVertexAttribArray(this._glAttr.pickPos);
    gl.vertexAttribPointer(this._glAttr.pickPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this._glBuf.pick);
    gl.enableVertexAttribArray(this._glAttr.pickId);
    gl.vertexAttribPointer(this._glAttr.pickId, 3, gl.UNSIGNED_BYTE, true, 0, 0);

    gl.drawArrays(gl.TRIANGLES, 0, this._triVertCount);
    gl.disableVertexAttribArray(this._glAttr.pickId);

    const pixel = new Uint8Array(4);
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    gl.disable(gl.SCISSOR_TEST);

    // Restore visible frame immediately
    this._render3DWebGL(this.ctx, W, H);

    const id = pixel[0] | (pixel[1] << 8) | (pixel[2] << 16);
    if (id <= 0 || id > this.grid.nx * this.grid.ny * this.grid.nz) return null;
    return id - 1;
  }

  _drawSelectedCellHighlight(ctx, g, cellIdx, project, explodeStep, flat) {
    const i = cellIdx % g.nx;
    const j = Math.floor(cellIdx / g.nx) % g.ny;
    const k = Math.floor(cellIdx / (g.nx * g.ny));
    const zShift = (k - 0.5 * (g.nz - 1)) * explodeStep;
    const pts = [];
    if (g.is_corner_point && g.coord && g.zcorn) {
      const cw = new Float32Array(24);
      evalCpgCorners(g.coord, g.zcorn, g.nx, g.ny, i, j, k, zShift, cw);
      for (let q = 0; q < 8; q++) pts.push(project(cw[q * 3], cw[q * 3 + 1], cw[q * 3 + 2]));
    } else {
      const cen = this._getCenter(g, cellIdx, flat);
      const sz = this._getSize(g, cellIdx, flat);
      if (!cen || !sz) return;
      const hx = sz[0] * 0.5, hy = sz[1] * 0.5, hz = sz[2] * 0.5;
      const x = cen[0], y = cen[1], z = cen[2] + zShift;
      const raw = [
        [x - hx, y - hy, z - hz], [x + hx, y - hy, z - hz], [x + hx, y + hy, z - hz], [x - hx, y + hy, z - hz],
        [x - hx, y - hy, z + hz], [x + hx, y - hy, z + hz], [x + hx, y + hy, z + hz], [x - hx, y + hy, z + hz]
      ];
      for (const p of raw) pts.push(project(p[0], p[1], p[2]));
    }
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7]
    ];
    ctx.save();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.2 * this.dpr;
    ctx.beginPath();
    for (const [a, b] of edges) {
      ctx.moveTo(pts[a][0], pts[a][1]);
      ctx.lineTo(pts[b][0], pts[b][1]);
    }
    ctx.stroke();
    ctx.restore();
  }

  // =========================================================================
  // True Corner-Point 2D Layer Map (Real-World Rotated Polygons or I-J Grid)
  // =========================================================================

  _render2DLayerMap(ctx, W, H) {
    const g = this.grid;
    const vals = this.propData.values;
    const [lo, hi] = this.getScaleBounds();
    const kLayer = this._kFilter > 0 ? Math.min(g.nz - 1, this._kFilter - 1) : 0;
    const cutVal = this._cutMinPct <= 0 ? -Infinity : (lo + (this._cutMinPct / 100) * (hi - lo));
    const iLim = Math.min(g.nx, this._iMax);
    const jLim = Math.min(g.ny, this._jMax);
    const isCpg = !!(g.is_corner_point && g.coord && g.zcorn);
    const flat = this._isFlatCoords(g);

    ctx.font = `${12 * this.dpr}px Consolas`;
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "left";
    ctx.fillText(
      `2D Layer Map (${isCpg ? "True Corner-Point X-Y" : "I-J"}) — Layer K = ${kLayer + 1} of ${g.nz}`,
      14 * this.dpr, H - 14 * this.dpr
    );

    if (isCpg) {
      const b = g.bounds;
      const spanX = Math.max(1e-3, b.xmax - b.xmin);
      const spanY = Math.max(1e-3, b.ymax - b.ymin);
      const margin = 48 * this.dpr;
      const availW = W - margin * 2 - 70 * this.dpr;
      const availH = H - margin * 2;
      const scale = Math.min(availW / spanX, availH / spanY) * this.zoom;
      const cx0 = 0.5 * (b.xmin + b.xmax);
      const cy0 = 0.5 * (b.ymin + b.ymax);
      const ox = (W - 70 * this.dpr) * 0.5 + this.panX * this.dpr;
      const oy = H * 0.5 + this.panY * this.dpr;

      const toMapX = wx => ox + (wx - cx0) * scale;
      const toMapY = wy => oy - (wy - cy0) * scale;
      const cw = new Float32Array(24);
      const drawWire2D = this.wireframe && (iLim * jLim <= 4000);
      const recordHits = (iLim * jLim <= 40000);

      for (let j = 0; j < jLim; j++) {
        for (let i = 0; i < iLim; i++) {
          const c = i + g.nx * (j + g.ny * kLayer);
          if (!g.actnum[c]) continue;
          const v = vals[c];
          if (v === null || v === undefined || !Number.isFinite(v) || v < cutVal) continue;
          evalCpgCorners(g.coord, g.zcorn, g.nx, g.ny, i, j, kLayer, 0, cw);
          const x0 = toMapX(cw[0]), y0 = toMapY(cw[1]);
          const x1 = toMapX(cw[3]), y1 = toMapY(cw[4]);
          const x2 = toMapX(cw[6]), y2 = toMapY(cw[7]);
          const x3 = toMapX(cw[9]), y3 = toMapY(cw[10]);

          const t = (v - lo) / (hi - lo);
          const [r, gr, bl] = this._sampleColor(t);
          ctx.fillStyle = `rgb(${r},${gr},${bl})`;
          ctx.beginPath();
          ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3);
          ctx.closePath();
          ctx.fill();
          if (drawWire2D || c === this.selectedCellIdx) {
            ctx.strokeStyle = c === this.selectedCellIdx ? "#ffffff" : "rgba(15,23,42,0.38)";
            ctx.lineWidth = (c === this.selectedCellIdx ? 2.5 : 0.65) * this.dpr;
            ctx.stroke();
          }
          if (recordHits) {
            this._hitPolys.push({ cellIdx: c, poly: [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] });
          }
        }
      }

      if (this.showWells && g.wells && g.wells.length) {
        for (const w of g.wells) {
          if (w.head_i >= iLim || w.head_j >= jLim) continue;
          const idx = w.head_i + g.nx * (w.head_j + g.ny * kLayer);
          const cen = this._getCenter(g, idx, flat);
          if (!cen) continue;
          this._draw2DWellMarker(ctx, toMapX(cen[0]), toMapY(cen[1]), w, kLayer, 8 * this.dpr);
        }
      }
      return;
    }

    // Structured uniform I-J map fallback
    const margin = 52 * this.dpr;
    const availW = W - margin * 2 - 70 * this.dpr;
    const availH = H - margin * 2;
    const cellPx = Math.min(availW / g.nx, availH / g.ny) * this.zoom;
    const ox = (W - 70 * this.dpr - cellPx * g.nx) / 2 + this.panX * this.dpr;
    const oy = (H - cellPx * g.ny) / 2 + this.panY * this.dpr;
    const drawWire2D = this.wireframe && cellPx >= 5 * this.dpr;
    const pad = drawWire2D ? 0 : 0.6;
    const recordHits = (iLim * jLim) <= 60000;

    for (let j = 0; j < jLim; j++) {
      for (let i = 0; i < iLim; i++) {
        const c = i + g.nx * (j + g.ny * kLayer);
        if (!g.actnum[c]) continue;
        const v = vals[c];
        if (v === null || v === undefined || !Number.isFinite(v) || v < cutVal) continue;
        const t = (v - lo) / (hi - lo);
        const [r, gr, bl] = sampleColormap(this._colormap, t);
        const x = ox + i * cellPx, y = oy + j * cellPx;
        ctx.fillStyle = `rgb(${r},${gr},${bl})`;
        ctx.fillRect(x, y, cellPx + pad, cellPx + pad);
        if (drawWire2D || c === this.selectedCellIdx) {
          ctx.strokeStyle = c === this.selectedCellIdx ? "#ffffff" : "rgba(15,23,42,0.45)";
          ctx.lineWidth = (c === this.selectedCellIdx ? 2.5 : 0.8) * this.dpr;
          ctx.strokeRect(x, y, cellPx, cellPx);
        }
        if (recordHits) {
          this._hitPolys.push({ cellIdx: c, poly: [[x, y], [x + cellPx, y], [x + cellPx, y + cellPx], [x, y + cellPx]] });
        }
      }
    }

    if (this.showWells && g.wells && g.wells.length) {
      for (const w of g.wells) {
        if (w.head_i >= iLim || w.head_j >= jLim) continue;
        this._draw2DWellMarker(ctx, ox + (w.head_i + 0.5) * cellPx, oy + (w.head_j + 0.5) * cellPx, w, kLayer, Math.max(6, cellPx * 0.24));
      }
    }
  }

  _draw2DWellMarker(ctx, wx, wy, w, kLayer, radius) {
    const isInj = w.well_type === "INJE";
    const perfInLayer = (w.completions || []).some(cm => cm.k === kLayer);
    const col = isInj ? "#38bdf8" : "#f97316";
    ctx.save();
    ctx.beginPath();
    ctx.arc(wx, wy, radius, 0, Math.PI * 2);
    ctx.fillStyle = perfInLayer ? col : "rgba(15,23,42,0.75)";
    ctx.fill();
    ctx.lineWidth = 2.0 * this.dpr;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${10 * this.dpr}px Consolas`;
    ctx.textAlign = "center";
    ctx.fillText(isInj ? "▲" : "●", wx, wy + 3.5 * this.dpr);

    const tag = w.name;
    ctx.font = `bold ${10.5 * this.dpr}px Segoe UI`;
    const tw = ctx.measureText(tag).width + 8 * this.dpr;
    const bx = wx - tw / 2, by = wy - radius - 8 * this.dpr;
    ctx.fillStyle = "rgba(15,23,42,0.88)";
    ctx.fillRect(bx, by - 11 * this.dpr, tw, 15 * this.dpr);
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.1 * this.dpr;
    ctx.strokeRect(bx, by - 11 * this.dpr, tw, 15 * this.dpr);
    ctx.fillStyle = "#f8fafc";
    ctx.fillText(tag, wx, by);
    ctx.restore();
  }

  // =========================================================================
  // 2D Software Fallback (only if browser has WebGL completely disabled)
  // =========================================================================

  _render3DFallback2D(ctx, W, H) {
    const g = this.grid;
    const vals = this.propData.values;
    const [lo, hi] = this.getScaleBounds();
    const cutVal = this._cutMinPct <= 0 ? -Infinity : (lo + (this._cutMinPct / 100) * (hi - lo));
    const cam = this._getCameraParams(W, H);
    const project = this._makeProjector(cam);
    const flat = this._isFlatCoords(g);
    const isCpg = !!(g.is_corner_point && g.coord && g.zcorn);
    const nx = g.nx, ny = g.ny, nz = g.nz;
    const iLim = Math.min(nx, this._iMax), jLim = Math.min(ny, this._jMax);
    const kStart = this._kFilter > 0 ? Math.min(nz - 1, this._kFilter - 1) : 0;
    const kEnd = this._kFilter > 0 ? kStart + 1 : nz;
    const avgLayerDz = (g.bounds.zmax - g.bounds.zmin) / Math.max(1, nz) || 10.0;
    const explodeStep = (this._explodePct / 100) * avgLayerDz * 1.6;
    const ijStep = (iLim * jLim * (kEnd - kStart) > 40000) ? 3 : 1;

    const cells = [];
    const cw = new Float32Array(24);
    for (let k = kStart; k < kEnd; k++) {
      const zShift = (k - 0.5 * (nz - 1)) * explodeStep;
      for (let j = 0; j < jLim; j += ijStep) {
        for (let i = 0; i < iLim; i += ijStep) {
          const c = i + nx * (j + ny * k);
          if (!g.actnum[c]) continue;
          const v = vals[c];
          if (v === null || v === undefined || !Number.isFinite(v) || v < cutVal) continue;
          const cen = this._getCenter(g, c, flat);
          const pCen = project(cen[0], cen[1], cen[2] + zShift);
          cells.push({ c, i, j, k, v, zShift, depth: pCen[2] });
        }
      }
    }
    cells.sort((a, b) => b.depth - a.depth);

    const FACES = [
      { idx: [0, 1, 2, 3], shade: 1.05 }, { idx: [4, 7, 6, 5], shade: 0.62 },
      { idx: [0, 4, 5, 1], shade: 0.88 }, { idx: [2, 6, 7, 3], shade: 0.78 },
      { idx: [1, 5, 6, 2], shade: 0.94 }, { idx: [3, 7, 4, 0], shade: 0.72 }
    ];
    for (const cell of cells) {
      let vtx;
      if (isCpg) {
        evalCpgCorners(g.coord, g.zcorn, nx, ny, cell.i, cell.j, cell.k, cell.zShift, cw);
        vtx = [];
        for (let q = 0; q < 8; q++) vtx.push(project(cw[q * 3], cw[q * 3 + 1], cw[q * 3 + 2]));
      } else {
        const cen = this._getCenter(g, cell.c, flat), sz = this._getSize(g, cell.c, flat);
        const hx = sz[0] * 0.5, hy = sz[1] * 0.5, hz = sz[2] * 0.5;
        const x = cen[0], y = cen[1], z = cen[2] + cell.zShift;
        vtx = [
          project(x - hx, y - hy, z - hz), project(x + hx, y - hy, z - hz),
          project(x + hx, y + hy, z - hz), project(x - hx, y + hy, z - hz),
          project(x - hx, y - hy, z + hz), project(x + hx, y - hy, z + hz),
          project(x + hx, y + hy, z + hz), project(x - hx, y + hy, z + hz)
        ];
      }
      const [br, bg, bb] = this._sampleColor((cell.v - lo) / (hi - lo));
      for (const f of FACES) {
        const p0 = vtx[f.idx[0]], p1 = vtx[f.idx[1]], p2 = vtx[f.idx[2]], p3 = vtx[f.idx[3]];
        const cross = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        if (cross >= 0) continue;
        ctx.fillStyle = `rgb(${Math.min(255, Math.round(br * f.shade))},${Math.min(255, Math.round(bg * f.shade))},${Math.min(255, Math.round(bb * f.shade))})`;
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]);
        ctx.closePath(); ctx.fill();
        this._hitPolys.push({ cellIdx: cell.c, poly: [[p0[0], p0[1]], [p1[0], p1[1]], [p2[0], p2[1]], [p3[0], p3[1]]] });
      }
    }
    if (this.showWells && g.wells && g.wells.length) {
      this._renderWells3D(ctx, g, project, g.bounds, avgLayerDz, explodeStep, flat);
    }
    this._drawAxisTriad(ctx, 44 * this.dpr, H - 44 * this.dpr, cam.cy, cam.sy, cam.cp, cam.sp);
  }

  // =========================================================================
  // 3D Wellbores, Perforations, Labels & Orientation Triad
  // =========================================================================

  _renderWells3D(ctx, g, project, b, avgLayerDz, explodeStep, flat) {
    const zSpan = Math.max(10, b.zmax - b.zmin);
    const stickUp = zSpan * 0.45;
    const compactLabels = g.wells.length > 6;

    for (const w of g.wells) {
      const comps = (w.completions && w.completions.length)
        ? w.completions
        : [{ i: w.head_i, j: w.head_j, k: 0, status: "OPEN" }];

      const sortedComps = [...comps].sort((a, c2) => a.k - c2.k);
      const topCellIdx = w.head_i + g.nx * (w.head_j + g.ny * 0);
      const topCen = this._getCenter(g, topCellIdx, flat) || this._getCenter(g, 0, flat);
      const topSz = this._getSize(g, topCellIdx, flat) || [1, 1, 1];
      const topZShift = (0 - 0.5 * (g.nz - 1)) * explodeStep;

      const surfaceZ = (topCen[2] - topSz[2] * 0.5 + topZShift) - stickUp;
      const pSurface = project(topCen[0], topCen[1], surfaceZ);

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
      if (perfPts.length) pathPts.push(perfPts[perfPts.length - 1].pBot);

      const isInj = w.well_type === "INJE";
      const mainColor = isInj ? "#38bdf8" : "#f97316";
      const glowColor = isInj ? "rgba(56,189,248,0.45)" : "rgba(249,115,22,0.45)";

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pathPts[0][0], pathPts[0][1]);
      for (let i = 1; i < pathPts.length; i++) ctx.lineTo(pathPts[i][0], pathPts[i][1]);
      ctx.strokeStyle = "rgba(15,23,42,0.92)";
      ctx.lineWidth = (compactLabels ? 4.0 : 5.4) * this.dpr;
      ctx.lineCap = "round";
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(pathPts[0][0], pathPts[0][1]);
      for (let i = 1; i < pathPts.length; i++) ctx.lineTo(pathPts[i][0], pathPts[i][1]);
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = (compactLabels ? 2.0 : 2.6) * this.dpr;
      ctx.stroke();

      for (const pf of perfPts) {
        ctx.beginPath();
        ctx.moveTo(pf.pTop[0], pf.pTop[1]);
        ctx.lineTo(pf.pBot[0], pf.pBot[1]);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = (compactLabels ? 2.8 : 4.2) * this.dpr;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(pf.pMid[0], pf.pMid[1], (compactLabels ? 3.2 : 5.0) * this.dpr, 0, Math.PI * 2);
        ctx.fillStyle = glowColor;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(pf.pMid[0], pf.pMid[1], (compactLabels ? 2.0 : 3.0) * this.dpr, 0, Math.PI * 2);
        ctx.fillStyle = mainColor;
        ctx.fill();
      }

      const wx = pSurface[0], wy = pSurface[1];
      ctx.beginPath();
      ctx.arc(wx, wy, (compactLabels ? 4.2 : 5.5) * this.dpr, 0, Math.PI * 2);
      ctx.fillStyle = mainColor;
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.6 * this.dpr;
      ctx.stroke();

      const icon = isInj ? "▲" : "●";
      const label = compactLabels ? `${icon} ${w.name}` : `${icon} ${w.name} (${isInj ? w.fluid + " INJ" : "PROD"})`;
      ctx.font = `bold ${(compactLabels ? 9.5 : 11) * this.dpr}px Segoe UI, sans-serif`;
      const tw = ctx.measureText(label).width + 10 * this.dpr;
      const th = (compactLabels ? 15 : 18) * this.dpr;
      const bx = wx - tw / 2;
      const by = wy - th - 6 * this.dpr;

      ctx.fillStyle = "rgba(15,23,42,0.90)";
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 4 * this.dpr);
      ctx.fill();
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = 1.2 * this.dpr;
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
      { label: "X (E)", dx: 1, dy: 0, dz: 0, color: "#f87171" },
      { label: "Y (N)", dx: 0, dy: 1, dz: 0, color: "#4ade80" },
      { label: "Z (Depth)", dx: 0, dy: 0, dz: -1, color: "#38bdf8" },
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
