/**
 * Client-Side Universal ECLIPSE & INTERSECT Binary/Text Parser (Pure Browser JavaScript).
 *
 * Enables ResViz to run 100% serverless on Hugging Face Static Spaces and GitHub Pages:
 *  - Binary Fortran unformatted (BE/LE auto-detect):
 *      .EGRID, .GRID, .INIT, .UNRST, .RST, .Xnnnn, .SMSPEC, .UNSMRY
 *  - 3D Well Extraction:
 *      ZWEL + IWEL + ICON (binary restart) and WELSPECS + COMPDAT + WCONINJE/WCONPROD (.DATA/.INC)
 *  - Text / Tabular:
 *      .SMRY, .RSM, .CSV, .PRT, .MSG
 */

(function (global) {
  const KNOWN_STATIC = new Set([
    "PORO", "PORV", "PERMX", "PERMY", "PERMZ", "DX", "DY", "DZ", "DEPTH",
    "NTG", "TRANX", "TRANY", "TRANZ", "MULTX", "MULTY", "MULTZ",
    "FIPNUM", "SATNUM", "PVTNUM", "EQLNUM", "ROCKNUM", "ACTNUM",
    "SIGMAV", "SWATINIT", "TOPS", "MINPVV"
  ]);
  const DUAL_FRAC_PROPS = new Set(["PORO", "PORV", "PERMX", "PERMY", "PERMZ", "NTG", "TRANX", "TRANY", "TRANZ"]);
  const KNOWN_DYNAMIC = new Set([
    "PRESSURE", "SWAT", "SOIL", "SGAS", "RS", "RV", "PBUB", "TEMP"
  ]);

  function decodeAscii(bytes, start, len) {
    let s = "";
    for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[start + i]);
    return s;
  }

  function decodeEclBinary(arrayBuffer, wantedSet = null) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 24) return [];
    const view = new DataView(arrayBuffer);

    const beLen = view.getInt32(0, false);
    const leLen = view.getInt32(0, true);
    let littleEndian = false;
    if (beLen === 16) littleEndian = false;
    else if (leLen === 16) littleEndian = true;
    else {
      // Detect Git LFS text pointer ("version https://git-lfs.github.com/spec/v1")
      if (beLen === 0x76657273 && decodeAscii(bytes, 0, Math.min(40, bytes.length)).startsWith("version https://git-lfs")) {
        throw new Error("Git LFS pointer file detected (not the actual binary data). Run 'git lfs install && git lfs pull' locally, or use the preloaded online app.");
      }
      throw new Error(`Not a valid ECLIPSE binary file (header=${beLen}/${leLen})`);
    }

    const records = [];
    let pos = 0;
    const total = bytes.length;

    while (pos + 24 <= total) {
      const recLen = view.getInt32(pos, littleEndian);
      if (recLen !== 16) break;
      pos += 4;

      const kw = decodeAscii(bytes, pos, 8).trimEnd();
      const count = view.getInt32(pos + 8, littleEndian);
      const dtype = decodeAscii(bytes, pos + 12, 4);
      pos += 16;

      const recEnd = view.getInt32(pos, littleEndian);
      if (recEnd !== 16) throw new Error(`Header mismatch in ${kw}`);
      pos += 4;

      let baseType = dtype;
      let elemSize = 0;
      let charWidth = 8;
      if (/^C\d{3}$/.test(dtype)) {
        baseType = "CHAR";
        charWidth = parseInt(dtype.slice(1), 10);
        elemSize = charWidth;
      } else if (dtype === "INTE" || dtype === "REAL" || dtype === "LOGI") {
        elemSize = 4;
      } else if (dtype === "DOUB" || dtype === "CHAR") {
        elemSize = 8;
      } else {
        baseType = "MESS";
        elemSize = 0;
      }

      if (baseType === "MESS" || count <= 0) {
        if (!wantedSet || wantedSet.has(kw)) records.push({ keyword: kw, dtype, values: [] });
        continue;
      }

      // Fast-skip unwanted records without allocating any memory (huge win on 190MB+ .INIT files!)
      const skip = wantedSet && !wantedSet.has(kw);
      if (skip) {
        let remaining = count;
        while (remaining > 0 && pos + 4 <= total) {
          const blkLen = view.getInt32(pos, littleEndian);
          pos += 4;
          if (blkLen <= 0 || pos + blkLen + 4 > total) {
            throw new Error(`Truncated data block in ${kw}`);
          }
          pos += blkLen + 4;
          remaining -= Math.floor(blkLen / elemSize);
        }
        continue;
      }

      const useTypedF32 = (baseType === "REAL" || baseType === "DOUB") && count >= 1024;
      const useTypedI32 = (baseType === "INTE") && count >= 1024;
      const values = useTypedF32 ? new Float32Array(count) : (useTypedI32 ? new Int32Array(count) : []);
      let outIdx = 0;
      let remaining = count;
      while (remaining > 0 && pos + 4 <= total) {
        const blkLen = view.getInt32(pos, littleEndian);
        pos += 4;
        if (blkLen <= 0 || pos + blkLen + 4 > total) {
          throw new Error(`Truncated data block in ${kw}`);
        }
        const nElems = Math.floor(blkLen / elemSize);
        if (baseType === "CHAR") {
          for (let i = 0; i < nElems; i++) {
            values.push(decodeAscii(bytes, pos + i * charWidth, charWidth).trimEnd());
          }
        } else if (baseType === "INTE") {
          if (useTypedI32) {
            for (let i = 0; i < nElems && outIdx < count; i++) values[outIdx++] = view.getInt32(pos + i * 4, littleEndian);
          } else {
            for (let i = 0; i < nElems; i++) values.push(view.getInt32(pos + i * 4, littleEndian));
          }
        } else if (baseType === "LOGI") {
          for (let i = 0; i < nElems; i++) values.push(view.getInt32(pos + i * 4, littleEndian) !== 0);
        } else if (baseType === "REAL") {
          if (useTypedF32) {
            for (let i = 0; i < nElems && outIdx < count; i++) values[outIdx++] = view.getFloat32(pos + i * 4, littleEndian);
          } else {
            for (let i = 0; i < nElems; i++) values.push(view.getFloat32(pos + i * 4, littleEndian));
          }
        } else if (baseType === "DOUB") {
          if (useTypedF32) {
            for (let i = 0; i < nElems && outIdx < count; i++) values[outIdx++] = view.getFloat64(pos + i * 8, littleEndian);
          } else {
            for (let i = 0; i < nElems; i++) values.push(view.getFloat64(pos + i * 8, littleEndian));
          }
        }
        pos += blkLen;
        const blkEnd = view.getInt32(pos, littleEndian);
        if (blkEnd !== blkLen) throw new Error(`Block trailer mismatch in ${kw}`);
        pos += 4;
        remaining -= nElems;
      }
      records.push({ keyword: kw, dtype, values });
    }
    return records;
  }

  function expandActiveToFull(values, actnum, ncells) {
    if (values.length === ncells) {
      return values instanceof Float32Array ? values : Float32Array.from(values);
    }
    let nAct = 0;
    for (let i = 0; i < actnum.length; i++) if (actnum[i]) nAct++;
    if (values.length === nAct && actnum.length === ncells) {
      const full = new Float32Array(ncells);
      full.fill(NaN);
      let ai = 0;
      for (let i = 0; i < ncells; i++) {
        if (actnum[i]) full[i] = values[ai++];
      }
      return full;
    }
    const out = new Float32Array(ncells);
    out.fill(NaN);
    const lim = Math.min(ncells, values.length);
    for (let i = 0; i < lim; i++) out[i] = values[i];
    return out;
  }

  /**
   * Expand Dual-Porosity / Dual-Permeability .INIT active array (packed by PORV > 0 over 2*ncells)
   * into Matrix Float32Array(ncells) and optional Fracture Float32Array(ncells).
   */
  function expandDualPermFromPorv(values, porv, ncells, wantFrac) {
    const mat = new Float32Array(ncells);
    mat.fill(NaN);
    const frac = wantFrac ? new Float32Array(ncells) : null;
    if (frac) frac.fill(NaN);

    let ai = 0;
    const vLen = values.length;
    for (let i = 0; i < ncells && ai < vLen; i++) {
      if (porv[i] > 0) mat[i] = values[ai++];
    }
    if (porv.length >= 2 * ncells) {
      for (let i = 0; i < ncells && ai < vLen; i++) {
        if (porv[ncells + i] > 0) {
          const val = values[ai++];
          if (frac) frac[i] = val;
        }
      }
    }
    return { mat, frac };
  }

  function computeGeometryFromEgrid(nx, ny, nz, coord, zcorn) {
    const ncells = nx * ny * nz;
    const centers = new Float32Array(ncells * 3);
    const sizes = new Float32Array(ncells * 3);
    const nx2 = 2 * nx, ny2 = 2 * ny, layerStride = nx2 * ny2;

    const pillarX = (pi, pj, z) => {
      const base = 6 * (pi + (nx + 1) * pj);
      const z1 = coord[base + 2], z2 = coord[base + 5];
      if (Math.abs(z2 - z1) < 1e-9) return coord[base];
      return coord[base] + ((z - z1) / (z2 - z1)) * (coord[base + 3] - coord[base]);
    };
    const pillarY = (pi, pj, z) => {
      const base = 6 * (pi + (nx + 1) * pj);
      const z1 = coord[base + 2], z2 = coord[base + 5];
      if (Math.abs(z2 - z1) < 1e-9) return coord[base + 1];
      return coord[base + 1] + ((z - z1) / (z2 - z1)) * (coord[base + 4] - coord[base + 1]);
    };

    for (let k = 0; k < nz; k++) {
      const zTopBase = (2 * k) * layerStride;
      const zBotBase = (2 * k + 1) * layerStride;
      for (let j = 0; j < ny; j++) {
        const row0 = (2 * j) * nx2;
        const row1 = (2 * j + 1) * nx2;
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          const i2 = 2 * i;
          const zt = 0.25 * (
            zcorn[zTopBase + row0 + i2] + zcorn[zTopBase + row0 + i2 + 1] +
            zcorn[zTopBase + row1 + i2] + zcorn[zTopBase + row1 + i2 + 1]
          );
          const zb = 0.25 * (
            zcorn[zBotBase + row0 + i2] + zcorn[zBotBase + row0 + i2 + 1] +
            zcorn[zBotBase + row1 + i2] + zcorn[zBotBase + row1 + i2 + 1]
          );
          const zc = 0.5 * (zt + zb);
          const dz = Math.max(1e-3, Math.abs(zb - zt));

          const x00 = pillarX(i, j, zc), y00 = pillarY(i, j, zc);
          const x10 = pillarX(i + 1, j, zc), y10 = pillarY(i + 1, j, zc);
          const x01 = pillarX(i, j + 1, zc), y01 = pillarY(i, j + 1, zc);
          const x11 = pillarX(i + 1, j + 1, zc), y11 = pillarY(i + 1, j + 1, zc);

          const c3 = c * 3;
          centers[c3] = 0.25 * (x00 + x10 + x01 + x11);
          centers[c3 + 1] = 0.25 * (y00 + y10 + y01 + y11);
          centers[c3 + 2] = zc;

          // True edge lengths (handles rotated UTM / Petrel grids like OLYMPUS cleanly)
          const dxA = Math.hypot(x10 - x00, y10 - y00);
          const dxB = Math.hypot(x11 - x01, y11 - y01);
          const dyA = Math.hypot(x01 - x00, y01 - y00);
          const dyB = Math.hypot(x11 - x10, y11 - y10);
          sizes[c3] = Math.max(1e-3, 0.5 * (dxA + dxB));
          sizes[c3 + 1] = Math.max(1e-3, 0.5 * (dyA + dyB));
          sizes[c3 + 2] = dz;
        }
      }
    }
    return { centers, sizes };
  }

  function computeGeometryFallback(nx, ny, nz, staticProps) {
    const ncells = nx * ny * nz;
    const dx = staticProps.DX;
    const dy = staticProps.DY;
    const dz = staticProps.DZ;
    const depth = staticProps.DEPTH;
    const xC = new Float32Array(nx), yC = new Float32Array(ny);
    let acc = 0;
    for (let i = 0; i < nx; i++) { const w = (dx && dx[i]) || 50; xC[i] = acc + 0.5 * w; acc += w; }
    acc = 0;
    for (let j = 0; j < ny; j++) { const w = (dy && dy[j * nx]) || 50; yC[j] = acc + 0.5 * w; acc += w; }

    const centers = new Float32Array(ncells * 3);
    const sizes = new Float32Array(ncells * 3);
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          const dxi = (dx && dx[c]) || 50;
          const dyi = (dy && dy[c]) || 50;
          const dzi = (dz && dz[c]) || 10;
          const zc = (depth && Number.isFinite(depth[c])) ? depth[c] : (k + 0.5) * dzi;
          const c3 = c * 3;
          centers[c3] = xC[i];
          centers[c3 + 1] = yC[j];
          centers[c3 + 2] = zc;
          sizes[c3] = dxi;
          sizes[c3 + 1] = dyi;
          sizes[c3 + 2] = dzi;
        }
      }
    }
    return { centers, sizes };
  }

  /**
   * Fast streaming parser for ASCII .GRDECL property keywords (PORO, PERMX/Y/Z, NTG, SATNUM, etc.)
   * with N*value repeat expansion. Skips COORD/ZCORN when binary .EGRID is already loaded.
   */
  function parseGrdeclProperties(text, ncells) {
    const found = {};
    if (!text || ncells <= 0) return found;
    const len = text.length;
    let i = 0;

    const skipWsAndComments = () => {
      while (i < len) {
        const ch = text.charCodeAt(i);
        if (ch <= 32) { i++; continue; }
        if (ch === 45 && i + 1 < len && text.charCodeAt(i + 1) === 45) { // "--"
          while (i < len && text.charCodeAt(i) !== 10) i++;
          continue;
        }
        break;
      }
    };

    const readToken = () => {
      skipWsAndComments();
      if (i >= len) return null;
      if (text.charCodeAt(i) === 47) { i++; return "/"; }
      const start = i;
      while (i < len) {
        const ch = text.charCodeAt(i);
        if (ch <= 32 || ch === 47) break;
        if (ch === 45 && i + 1 < len && text.charCodeAt(i + 1) === 45) break;
        i++;
      }
      return text.slice(start, i);
    };

    while (i < len) {
      const tok = readToken();
      if (!tok) break;
      const kw = tok.toUpperCase();
      if (kw === "COORD" || kw === "ZCORN" || kw === "SPECGRID" || kw === "MAPAXES" || kw === "GRIDUNIT") {
        // Fast-skip to terminating "/"
        while (i < len) {
          const t = readToken();
          if (!t || t === "/") break;
        }
        continue;
      }
      if (!KNOWN_STATIC.has(kw)) continue;

      const arr = new Float32Array(ncells);
      let idx = 0;
      while (i < len) {
        const vt = readToken();
        if (!vt || vt === "/") break;
        const star = vt.indexOf("*");
        if (star > 0) {
          const rep = parseInt(vt.slice(0, star), 10);
          const val = parseFloat(vt.slice(star + 1));
          if (!Number.isNaN(rep) && !Number.isNaN(val)) {
            const end = Math.min(ncells, idx + rep);
            arr.fill(val, idx, end);
            idx = end;
          }
        } else {
          const val = parseFloat(vt);
          if (!Number.isNaN(val) && idx < ncells) arr[idx++] = val;
        }
      }
      if (idx === ncells) {
        found[kw] = arr;
      }
    }
    return found;
  }

  function extractWellsFromRestart(recs, nx, ny, nz) {
    // Group records per report step so early/late steps with NWELLS=0 or missing ZWEL
    // never overwrite valid INTEHEAD/ZWEL/IWEL/ICON blocks from other steps.
    const steps = [];
    let cur = { ih: null, zwel: null, iwel: null, icon: null };
    for (const r of recs) {
      if (r.keyword === "SEQNUM" || (r.keyword === "INTEHEAD" && cur.ih && cur.zwel)) {
        if (cur.ih && cur.zwel && cur.iwel && cur.icon) steps.push(cur);
        cur = { ih: null, zwel: null, iwel: null, icon: null };
      }
      if (r.keyword === "INTEHEAD" && r.values.length >= 34) cur.ih = r.values;
      else if (r.keyword === "ZWEL" && r.values.length) cur.zwel = r.values;
      else if (r.keyword === "IWEL" && r.values.length) cur.iwel = r.values;
      else if (r.keyword === "ICON" && r.values.length) cur.icon = r.values;
    }
    if (cur.ih && cur.zwel && cur.iwel && cur.icon) steps.push(cur);
    if (!steps.length) return [];

    const wellMap = new Map();
    for (const st of steps) {
      const { ih, zwel, iwel, icon } = st;
      const nwells = ih[16];
      const ncwmax = Math.max(1, ih[17]);
      const niwelz = Math.max(1, ih[24]);
      const nzwelz = Math.max(1, ih[27]);
      const niconz = Math.max(1, ih[32]);
      if (nwells <= 0) continue;

      for (let w = 0; w < nwells; w++) {
        if (w * nzwelz >= zwel.length || (w + 1) * niwelz > iwel.length) break;
        const name = String(zwel[w * nzwelz]).trim();
        if (!name) continue;
        const baseW = w * niwelz;
        const rawHi = iwel[baseW];
        const rawHj = iwel[baseW + 1];
        const ncomp = Math.max(0, Math.min(ncwmax, iwel[baseW + 4] || 0));
        const tcode = Math.abs(iwel[baseW + 6] || 1);
        const well_type = tcode === 1 ? "PROD" : (tcode >= 2 && tcode <= 5 ? "INJE" : "UNKNOWN");
        const fluid = tcode === 4 ? "GAS" : (tcode === 3 || tcode === 5 ? "WATER" : "OIL");

        const completions = [];
        for (let c = 0; c < ncomp; c++) {
          const b = (w * ncwmax + c) * niconz;
          if (b + 6 > icon.length) break;
          const ci = icon[b + 1], cj = icon[b + 2], ck = icon[b + 3];
          if (ci <= 0 && cj <= 0 && ck <= 0) continue;
          completions.push({
            i: Math.max(0, Math.min(nx - 1, ci - 1)),
            j: Math.max(0, Math.min(ny - 1, cj - 1)),
            k: Math.max(0, Math.min(nz - 1, ck - 1)),
            status: icon[b + 5] > 0 ? "OPEN" : "SHUT"
          });
        }
        const hi = rawHi > 0 ? Math.max(0, Math.min(nx - 1, rawHi - 1)) : (completions[0]?.i ?? 0);
        const hj = rawHj > 0 ? Math.max(0, Math.min(ny - 1, rawHj - 1)) : (completions[0]?.j ?? 0);
        wellMap.set(name, { name, well_type, fluid, head_i: hi, head_j: hj, completions });
      }
    }
    return Array.from(wellMap.values());
  }

  function extractWellsFromTextFiles(textByName, nx, ny, nz) {
    const allText = Object.entries(textByName)
      .filter(([k]) => /\.(data|inc|sch|wel)$/i.test(k))
      .map(([, v]) => v)
      .join("\n");
    if (!allText) return [];

    const cleaned = allText.split(/\r?\n/).map(ln => ln.split("--")[0]).join("\n");
    const tokens = cleaned.match(/'[^']*'|"[^"]*"|\/|[A-Za-z0-9_.*+-]+/g) || [];
    const expand = tok => {
      if ((tok.startsWith("'") && tok.endsWith("'")) || (tok.startsWith('"') && tok.endsWith('"'))) return [tok.slice(1, -1)];
      if (tok.includes("*")) {
        const [l, r] = tok.split("*", 2);
        if (/^\d+$/.test(l)) return new Array(parseInt(l, 10)).fill(r === "" ? null : r);
      }
      return [tok];
    };
    const readTable = idx => {
      const recs = [];
      while (idx < tokens.length) {
        if (tokens[idx] === "/") { idx++; break; }
        const rec = [];
        while (idx < tokens.length && tokens[idx] !== "/") { rec.push(...expand(tokens[idx++])); }
        if (idx < tokens.length && tokens[idx] === "/") idx++;
        if (!rec.length) break;
        recs.push(rec);
      }
      return [recs, idx];
    };

    const map = {};
    let i = 0;
    while (i < tokens.length) {
      const kw = tokens[i++].toUpperCase();
      if (kw === "WELSPECS") {
        const [recs, ni] = readTable(i); i = ni;
        for (const r of recs) {
          const name = String(r[0] || "WELL").replace(/^['"]|['"]$/g, "");
          const hi = r[2] != null && !Number.isNaN(parseInt(r[2], 10)) ? Math.max(0, parseInt(r[2], 10) - 1) : 0;
          const hj = r[3] != null && !Number.isNaN(parseInt(r[3], 10)) ? Math.max(0, parseInt(r[3], 10) - 1) : 0;
          map[name] = {
            name, well_type: "UNKNOWN", fluid: String(r[5] || "OIL").toUpperCase(),
            head_i: hi, head_j: hj, completions: []
          };
        }
      } else if (kw === "COMPDAT") {
        const [recs, ni] = readTable(i); i = ni;
        for (const r of recs) {
          const name = String(r[0] || "WELL").replace(/^['"]|['"]$/g, "");
          const existing = map[name];
          const parsedI = (r[1] != null && !Number.isNaN(parseInt(r[1], 10))) ? Math.max(0, parseInt(r[1], 10) - 1) : (existing ? existing.head_i : 0);
          const parsedJ = (r[2] != null && !Number.isNaN(parseInt(r[2], 10))) ? Math.max(0, parseInt(r[2], 10) - 1) : (existing ? existing.head_j : 0);
          const k1 = Math.max(0, (parseInt(r[3], 10) || 1) - 1);
          const k2 = Math.max(k1, (parseInt(r[4], 10) || (k1 + 1)) - 1);
          const st = String(r[5] || "OPEN").toUpperCase();
          if (!map[name]) map[name] = { name, well_type: "UNKNOWN", fluid: "OIL", head_i: parsedI, head_j: parsedJ, completions: [] };
          for (let ck = k1; ck <= k2; ck++) {
            const exists = map[name].completions.some(x => x.i === parsedI && x.j === parsedJ && x.k === ck);
            if (!exists) map[name].completions.push({ i: Math.min(nx - 1, parsedI), j: Math.min(ny - 1, parsedJ), k: Math.min(nz - 1, ck), status: st });
          }
        }
      } else if (kw === "WCONINJE") {
        const [recs, ni] = readTable(i); i = ni;
        for (const r of recs) {
          const name = String(r[0] || "").replace(/^['"]|['"]$/g, "");
          if (map[name]) { map[name].well_type = "INJE"; map[name].fluid = String(r[1] || "WATER").toUpperCase(); }
        }
      } else if (kw === "WCONPROD") {
        const [recs, ni] = readTable(i); i = ni;
        for (const r of recs) {
          const name = String(r[0] || "").replace(/^['"]|['"]$/g, "");
          if (map[name]) { map[name].well_type = "PROD"; }
        }
      }
    }
    // Infer well_type when WCONINJE/WCONPROD is in an un-uploaded schedule file
    for (const w of Object.values(map)) {
      if (w.well_type === "UNKNOWN") {
        if (/^(INJ|WI|GI)|[_-]INJ/i.test(w.name) || w.fluid === "WATER" || w.fluid === "GAS") {
          w.well_type = "INJE";
        } else if (/^(PROD|OP|GP)|[_-]PROD/i.test(w.name) || w.fluid === "OIL") {
          w.well_type = "PROD";
        }
      }
    }
    return Object.values(map);
  }

  function parseAsciiSummary(text, isCsv) {
    const vectors = {}, units = {};
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (isCsv) {
      if (lines.length < 2) return { vectors, units };
      const headers = lines[0].split(",").map(s => s.trim());
      let start = 1;
      if (Number.isNaN(Number(lines[1].split(",")[0]))) {
        const uCols = lines[1].split(",");
        headers.forEach((h, i) => { units[h] = (uCols[i] || "").trim(); });
        start = 2;
      }
      headers.forEach(h => { vectors[h] = []; });
      for (let r = start; r < lines.length; r++) {
        const cols = lines[r].split(",").map(Number);
        if (cols.length < headers.length || cols.some(Number.isNaN)) continue;
        headers.forEach((h, i) => vectors[h].push(cols[i]));
      }
      return { vectors, units };
    }

    const hIdx = lines.findIndex(l => l.toUpperCase().startsWith("TIME"));
    if (hIdx < 0) return { vectors, units };
    const headers = lines[hIdx].split(/\s+/);
    let start = hIdx + 1;
    if (start < lines.length && !/^[+-]?\d/.test(lines[start])) {
      const utoks = lines[start].split(/\s+/);
      if (utoks.length === headers.length) headers.forEach((h, i) => { units[h] = utoks[i] === "-" ? "" : utoks[i]; });
      start++;
    }
    while (start < lines.length && /^[-=]+$/.test(lines[start])) start++;
    headers.forEach(h => { vectors[h] = []; });
    for (let r = start; r < lines.length; r++) {
      const cols = lines[r].split(/\s+/).map(Number);
      if (cols.length < headers.length || cols.some(Number.isNaN)) continue;
      headers.forEach((h, i) => vectors[h].push(cols[i]));
    }
    return { vectors, units };
  }

  /**
   * Parse a bundle of {name, buffer: ArrayBuffer} objects into a full ResViz in-memory case.
   */
  function parseCaseFiles(caseId, caseName, fileItems, sourceLabel = "Browser Local") {
    const byExt = {};
    const stepRst = [];
    const textByName = {};
    const decoder = new TextDecoder("utf-8");

    const grdeclBuffers = [];
    for (const item of fileItems) {
      const fname = item.name.split(/[\\/]/).pop();
      const m = fname.match(/(\.[^.]+)$/);
      const ext = m ? m[1].toLowerCase() : "";
      if (/^\.x\d{4}$/.test(ext)) stepRst.push({ name: fname, buffer: item.buffer });
      else if (ext === ".grdecl") grdeclBuffers.push({ name: fname, buffer: item.buffer });
      else byExt[ext] = { name: fname, buffer: item.buffer };
      if (/\.(prt|msg)$/i.test(fname)) {
        // Only decode the first 200 KB of huge field .PRT/.MSG logs
        textByName[fname] = decoder.decode(item.buffer.slice(0, 200000));
      } else if (/\.(data|inc|sch|wel|smry|rsm|csv)$/i.test(fname)) {
        textByName[fname] = decoder.decode(item.buffer);
      }
    }

    let nx = 0, ny = 0, nz = 0, unitSystem = "METRIC";
    let actnum = new Uint8Array(0), coord = null, zcorn = null;
    const staticProps = {};
    const dynamicSteps = [];
    let wells3d = [];
    const summaryVectors = {};
    const summaryUnits = {};
    const logs = {};
    let sourceFormat = "ECLIPSE/INTERSECT Binary";

    // 1. Grid (.EGRID / .GRID) — selective decode skips huge NNC arrays if unused
    const gridItem = byExt[".egrid"] || byExt[".grid"];
    const egridWant = new Set(["GRIDUNIT", "GRIDHEAD", "COORD", "ZCORN", "ACTNUM"]);
    if (gridItem) {
      for (const r of decodeEclBinary(gridItem.buffer, egridWant)) {
        if (r.keyword === "GRIDUNIT" && r.values.length) {
          unitSystem = /FEET|FT/i.test(String(r.values[0])) ? "FIELD" : "METRIC";
        } else if (r.keyword === "GRIDHEAD" && r.values.length >= 4) {
          nx = r.values[1]; ny = r.values[2]; nz = r.values[3];
        } else if (r.keyword === "COORD") coord = r.values;
        else if (r.keyword === "ZCORN") zcorn = r.values;
        else if (r.keyword === "ACTNUM") {
          actnum = new Uint8Array(r.values.length);
          for (let i = 0; i < r.values.length; i++) actnum[i] = r.values[i] > 0 ? Math.min(255, r.values[i]) : 0;
        }
      }
    }

    // 2. Init (.INIT) — selective decode + Dual-Porosity / Dual-Perm PORV mask support
    let initPorvMask = null;
    if (byExt[".init"]) {
      const initWant = new Set(["INTEHEAD", ...KNOWN_STATIC]);
      const rawInit = {};
      let initNz = 0, initNactive = 0;
      for (const r of decodeEclBinary(byExt[".init"].buffer, initWant)) {
        if (r.keyword === "INTEHEAD" && r.values.length >= 12) {
          if (!nx) { nx = r.values[8]; ny = r.values[9]; nz = r.values[10]; }
          initNz = r.values[10];
          initNactive = r.values[11];
          if (r.values[2] === 2) unitSystem = "FIELD";
          else if (r.values[2] === 1) unitSystem = "METRIC";
        } else if ((r.dtype === "REAL" || r.dtype === "DOUB" || r.dtype === "INTE") && KNOWN_STATIC.has(r.keyword)) {
          rawInit[r.keyword] = r.values;
        }
      }
      const ncells = nx * ny * nz;
      if (ncells > 0) {
        if (!actnum.length) { actnum = new Uint8Array(ncells); actnum.fill(1); }
        const porv = rawInit.PORV;
        const isDualPerm = !!(porv && porv.length === 2 * ncells && initNz === 2 * nz);
        if (isDualPerm) {
          sourceFormat = "ECLIPSE Dual-Perm Binary";
          initPorvMask = porv;
          // Store Matrix & Fracture PORV directly
          staticProps.PORV = porv instanceof Float32Array ? porv.subarray(0, ncells) : Float32Array.from(porv.slice(0, ncells));
          staticProps.PORV_FRAC = porv instanceof Float32Array ? porv.subarray(ncells, 2 * ncells) : Float32Array.from(porv.slice(ncells, 2 * ncells));
          for (const [k, v] of Object.entries(rawInit)) {
            if (k === "PORV") continue;
            if (v.length === initNactive || v.length > ncells) {
              const { mat, frac } = expandDualPermFromPorv(v, porv, ncells, DUAL_FRAC_PROPS.has(k));
              staticProps[k] = mat;
              if (frac) staticProps[`${k}_FRAC`] = frac;
            } else {
              staticProps[k] = expandActiveToFull(v, actnum, ncells);
            }
          }
        } else if (porv && porv.length === ncells) {
          // Single-porosity: PORV > 0 is the exact active mask in ECLIPSE .INIT
          const porvAct = new Uint8Array(ncells);
          let nPorvAct = 0;
          for (let i = 0; i < ncells; i++) if (porv[i] > 0) { porvAct[i] = 1; nPorvAct++; }
          const maskToUse = (initNactive === nPorvAct) ? porvAct : actnum;
          for (const [k, v] of Object.entries(rawInit)) {
            staticProps[k] = expandActiveToFull(v, maskToUse, ncells);
          }
        } else {
          for (const [k, v] of Object.entries(rawInit)) {
            staticProps[k] = expandActiveToFull(v, actnum, ncells);
          }
        }
      }
    }

    // 3. Restart (.UNRST / .RST / .Xnnnn)
    const rstSources = byExt[".unrst"] ? [byExt[".unrst"]] : (byExt[".rst"] ? [byExt[".rst"]] : stepRst.sort((a, b) => a.name.localeCompare(b.name)));
    const allRstRecs = [];
    for (const src of rstSources) {
      const recs = decodeEclBinary(src.buffer);
      allRstRecs.push(...recs);
      let cur = null;
      for (const r of recs) {
        if (r.keyword === "SEQNUM") {
          if (cur) dynamicSteps.push(cur);
          cur = { seqnum: r.values[0] ?? dynamicSteps.length, time_days: 0, props: {} };
        } else if (r.keyword === "INTEHEAD" && r.values.length >= 12) {
          if (!cur) cur = { seqnum: dynamicSteps.length, time_days: 0, props: {} };
          if (!nx) { nx = r.values[8]; ny = r.values[9]; nz = r.values[10]; }
          if (!actnum.length && nx * ny * nz > 0) actnum = new Array(nx * ny * nz).fill(1);
        } else if (r.keyword === "DOUBHEAD" && r.values.length && cur) {
          cur.time_days = Number(r.values[0]);
        } else if (r.keyword === "ENDSOL") {
          if (cur) { dynamicSteps.push(cur); cur = null; }
        } else if (cur && (r.dtype === "REAL" || r.dtype === "DOUB") && nx * ny * nz > 0) {
          if (KNOWN_DYNAMIC.has(r.keyword) || r.values.length === nx * ny * nz) {
            cur.props[r.keyword] = expandActiveToFull(r.values, actnum, nx * ny * nz);
          }
        }
      }
      if (cur && Object.keys(cur.props).length) dynamicSteps.push(cur);
    }

    // 3a. Fallback grid dimensions & ASCII COORD/ZCORN from .DATA / .GRDECL when no binary .EGRID is present
    if (!nx) {
      for (const [fn, txt] of Object.entries(textByName)) {
        if (/\.(data|inc)$/i.test(fn)) {
          const dm = extractDataDeckMetadata(txt).dims;
          if (dm) { nx = dm.nx; ny = dm.ny; nz = dm.nz; sourceFormat = "ASCII Deck (.DATA/.GRDECL)"; break; }
        }
      }
      if (!nx && grdeclBuffers.length) {
        for (const gb of grdeclBuffers) {
          const dm = extractDataDeckMetadata(decoder.decode(gb.buffer.slice(0, 65536))).dims;
          if (dm) { nx = dm.nx; ny = dm.ny; nz = dm.nz; sourceFormat = "ASCII Corner-Point (.GRDECL)"; break; }
        }
      }
    }

    const ncells = nx * ny * nz;

    // 3b. Parse ASCII .GRDECL property files (PORO, PERMX/Y/Z, NTG, SATNUM, plus COORD/ZCORN if no .EGRID)
    if (ncells > 0 && grdeclBuffers.length) {
      const needAsciiCpg = !gridItem && !(coord && zcorn);
      for (const gb of grdeclBuffers) {
        // Skip huge pure-geometry *_GRID.GRDECL if binary .EGRID/.GRID is already loaded
        if (gridItem && /grid\.grdecl$/i.test(gb.name) && gb.buffer.byteLength > 5 * 1024 * 1024) continue;
        const gText = decoder.decode(gb.buffer);
        const propsFound = parseGrdeclProperties(gText, ncells);
        for (const [k, arr] of Object.entries(propsFound)) {
          if (k === "ACTNUM" && !actnum.length) {
            actnum = new Uint8Array(ncells);
            for (let i = 0; i < ncells; i++) actnum[i] = arr[i] > 0 ? 1 : 0;
          } else if (k !== "ACTNUM" && !staticProps[k]) {
            staticProps[k] = arr;
          }
        }
        if (needAsciiCpg && (!coord || !zcorn) && /\b(COORD|ZCORN)\b/i.test(gText.slice(0, 131072))) {
          const readAsciiArray = (text, kwName, expectedLen) => {
            const re = new RegExp(`(?:^|[\\r\\n\\s])${kwName}(?:[\\s\\r\\n]|--[^\\n]*\\n)`, "i");
            const m = re.exec(text);
            if (!m) return null;
            const arr = new Float32Array(expectedLen);
            let pos = m.index + m[0].length, idx = 0, len = text.length;
            while (pos < len && idx < expectedLen) {
              while (pos < len) {
                const ch = text.charCodeAt(pos);
                if (ch <= 32) { pos++; continue; }
                if (ch === 45 && pos + 1 < len && text.charCodeAt(pos + 1) === 45) { while (pos < len && text.charCodeAt(pos) !== 10) pos++; continue; }
                break;
              }
              if (pos >= len || text.charCodeAt(pos) === 47) break;
              const st = pos;
              while (pos < len) {
                const ch = text.charCodeAt(pos);
                if (ch <= 32 || ch === 47) break;
                if (ch === 45 && pos + 1 < len && text.charCodeAt(pos + 1) === 45) break;
                pos++;
              }
              const tok = text.slice(st, pos);
              const star = tok.indexOf("*");
              if (star > 0) {
                const rep = parseInt(tok.slice(0, star), 10);
                const val = parseFloat(tok.slice(star + 1));
                if (!Number.isNaN(rep) && !Number.isNaN(val)) { const end = Math.min(expectedLen, idx + rep); arr.fill(val, idx, end); idx = end; }
              } else {
                const val = parseFloat(tok);
                if (!Number.isNaN(val)) arr[idx++] = val;
              }
            }
            return idx === expectedLen ? arr : null;
          };
          if (!coord) coord = readAsciiArray(gText, "COORD", 6 * (nx + 1) * (ny + 1));
          if (!zcorn) zcorn = readAsciiArray(gText, "ZCORN", 8 * ncells);
        }
      }
    }
    // Also check .DATA/.INC text files for inline DX/DY/DZ/PORO/PERMX when no binary .INIT/.EGRID was supplied
    if (ncells > 0 && !gridItem && !byExt[".init"]) {
      for (const [fn, txt] of Object.entries(textByName)) {
        if (!/\.(data|inc)$/i.test(fn)) continue;
        const propsFound = parseGrdeclProperties(txt, ncells);
        for (const [k, arr] of Object.entries(propsFound)) {
          if (k !== "ACTNUM" && !staticProps[k]) staticProps[k] = arr;
        }
      }
    }

    let centers = new Float32Array(0), sizes = new Float32Array(0);
    let bounds = { xmin: 0, xmax: 1, ymin: 0, ymax: 1, zmin: 0, zmax: 1 };
    if (ncells > 0) {
      if (!actnum.length) actnum = new Array(ncells).fill(1);
      const geom = (coord && zcorn && zcorn.length === 8 * ncells)
        ? computeGeometryFromEgrid(nx, ny, nz, coord, zcorn)
        : computeGeometryFallback(nx, ny, nz, staticProps);
      centers = geom.centers;
      sizes = geom.sizes;

      // Compute bounds over active cells (fallback to all cells if none active)
      let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity, zmin = Infinity, zmax = -Infinity;
      for (let c = 0; c < ncells; c++) {
        if (!actnum[c]) continue;
        const c3 = c * 3;
        const cx = centers[c3], cy = centers[c3 + 1], cz = centers[c3 + 2];
        if (cx < xmin) xmin = cx; if (cx > xmax) xmax = cx;
        if (cy < ymin) ymin = cy; if (cy > ymax) ymax = cy;
        if (cz < zmin) zmin = cz; if (cz > zmax) zmax = cz;
      }
      if (!Number.isFinite(xmin)) {
        for (let c = 0; c < ncells; c++) {
          const c3 = c * 3;
          const cx = centers[c3], cy = centers[c3 + 1], cz = centers[c3 + 2];
          if (cx < xmin) xmin = cx; if (cx > xmax) xmax = cx;
          if (cy < ymin) ymin = cy; if (cy > ymax) ymax = cy;
          if (cz < zmin) zmin = cz; if (cz > zmax) zmax = cz;
        }
      }
      bounds = { xmin, xmax, ymin, ymax, zmin, zmax };

      // Synthesize geometric static properties so .EGRID-only uploads render immediately!
      if (!staticProps.DEPTH) {
        const dArr = new Float32Array(ncells);
        for (let c = 0; c < ncells; c++) dArr[c] = centers[c * 3 + 2];
        staticProps.DEPTH = dArr;
      }
      if (!staticProps.DZ) {
        const dzArr = new Float32Array(ncells);
        for (let c = 0; c < ncells; c++) dzArr[c] = sizes[c * 3 + 2];
        staticProps.DZ = dzArr;
      }
      if (!staticProps.K_LAYER) {
        const kArr = new Float32Array(ncells);
        const layerSize = nx * ny;
        for (let c = 0; c < ncells; c++) kArr[c] = Math.floor(c / layerSize) + 1;
        staticProps.K_LAYER = kArr;
      }
    }

    // Wells (binary ZWEL/IWEL/ICON first, fallback to .DATA/.INC WELSPECS/COMPDAT)
    if (allRstRecs.length) wells3d = extractWellsFromRestart(allRstRecs, nx, ny, nz);
    if (!wells3d.length && ncells > 0) wells3d = extractWellsFromTextFiles(textByName, nx, ny, nz);

    // 4. Summary (.SMSPEC + .UNSMRY or ASCII .SMRY/.RSM/.CSV) — handles 18,000+ field vectors fast!
    if (byExt[".smspec"] && byExt[".unsmry"]) {
      const specWant = new Set(["KEYWORDS", "WGNAMES", "NUMS", "UNITS"]);
      const spec = {};
      for (const r of decodeEclBinary(byExt[".smspec"].buffer, specWant)) spec[r.keyword] = r.values;
      const kws = spec.KEYWORDS || [];
      const wgs = spec.WGNAMES || [];
      const nums = spec.NUMS || [];
      const uls = spec.UNITS || [];

      const unsmryWant = new Set(["PARAMS"]);
      const paramRecs = decodeEclBinary(byExt[".unsmry"].buffer, unsmryWant);
      const nSteps = paramRecs.length;

      // On huge field models (> 3,000 summary vectors), prioritize Field/Group/Well/Region/Time vectors
      // (skipping 10,000+ per-completion C* duplicates unless total <= 3,000) to keep memory & UI snappy.
      const largeSummary = kws.length > 3000;
      const keptIndices = [];
      const keptKeys = [];
      const seenKeys = new Set();

      for (let idx = 0; idx < kws.length; idx++) {
        const kw = String(kws[idx] || "").trim();
        if (!kw) continue;
        if (largeSummary && kw.startsWith("C") && kw !== "CPU") continue;
        const wg = String(wgs[idx] || "").trim();
        const num = nums[idx] || 0;
        let key = kw;
        if (wg && wg !== ":+:+:+:+" && !(kw.startsWith("F") && wg.toUpperCase() === "FIELD")) {
          key = (kw.startsWith("C") && num > 0) ? `${kw}:${wg}:${num}` : `${kw}:${wg}`;
        } else if (num > 0 && !kw.startsWith("F") && kw !== "TIME" && kw !== "YEARS") {
          key = `${kw}:${num}`;
        }
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        keptIndices.push(idx);
        keptKeys.push(key);
        summaryVectors[key] = new Float32Array(nSteps);
        summaryUnits[key] = String(uls[idx] || "").trim();
      }

      const nKept = keptIndices.length;
      for (let s = 0; s < nSteps; s++) {
        const vals = paramRecs[s].values;
        const vLen = vals.length;
        for (let m = 0; m < nKept; m++) {
          const col = keptIndices[m];
          if (col < vLen) summaryVectors[keptKeys[m]][s] = vals[col];
        }
      }
    } else {
      const asciiItem = byExt[".smry"] || byExt[".rsm"] || byExt[".csv"];
      if (asciiItem) {
        const isCsv = asciiItem.name.toLowerCase().endsWith(".csv");
        sourceFormat = isCsv ? "ASCII/CSV (.CSV)" : "ASCII Summary (.SMRY)";
        const parsed = parseAsciiSummary(textByName[asciiItem.name], isCsv);
        Object.assign(summaryVectors, parsed.vectors);
        Object.assign(summaryUnits, parsed.units);
      }
    }

    // 5. Logs
    for (const ext of [".prt", ".msg"]) {
      if (byExt[ext]) logs[byExt[ext].name] = textByName[byExt[ext].name].slice(0, 200000);
    }

    const dynNames = dynamicSteps.length ? Object.keys(dynamicSteps[0].props).sort() : [];
    const has3d = ncells > 0 && centers.length > 0;
    const has2d = Object.keys(summaryVectors).length > 1;

    const meta = {
      case_id: caseId,
      name: caseName,
      source_format: sourceFormat,
      source_dir: sourceLabel,
      files: fileItems.map(f => f.name.split(/[\\/]/).pop()).sort(),
      has_3d: has3d,
      has_2d: has2d,
      unit_system: unitSystem,
      grid: { nx, ny, nz, ncells, nactive: actnum.reduce((acc, v) => acc + (v ? 1 : 0), 0) },
      static_properties: Object.keys(staticProps).sort(),
      dynamic_properties: dynNames,
      timesteps: dynamicSteps.map(s => ({ seqnum: s.seqnum, time_days: Math.round(s.time_days * 1000) / 1000 })),
      summary_count: Object.keys(summaryVectors).length,
      wells_3d: wells3d,
      summary_units: summaryUnits,
      log_files: Object.keys(logs).sort()
    };

    const isCornerPoint = !!(coord && zcorn && coord.length >= 6 * (nx + 1) * (ny + 1) && zcorn.length === 8 * ncells);
    const coordF32 = isCornerPoint ? (coord instanceof Float32Array ? coord : new Float32Array(coord)) : null;
    const zcornF32 = isCornerPoint ? (zcorn instanceof Float32Array ? zcorn : new Float32Array(zcorn)) : null;

    return {
      meta,
      gridPayload: has3d ? {
        nx, ny, nz, unit_system: unitSystem, actnum, centers, sizes,
        coord: coordF32, zcorn: zcornF32, is_corner_point: isCornerPoint,
        wells: wells3d, bounds
      } : null,
      staticProps,
      dynamicSteps,
      summaryPayload: { case_id: caseId, name: caseName, unit_system: unitSystem, units: summaryUnits, vectors: summaryVectors },
      logs
    };
  }

  /**
   * Extract INCLUDE file paths and optional DIMENS/SPECGRID from an ECLIPSE .DATA/.INC text.
   */
  function extractDataDeckMetadata(text) {
    const includes = [];
    let dims = null;
    if (!text) return { includes, dims };
    const cleaned = text.split(/\r?\n/).map(ln => ln.split("--")[0]).join("\n");
    const tokens = cleaned.match(/'[^']*'|"[^"]*"|\/|[A-Za-z0-9_.*+\-\\\/]+/g) || [];
    for (let i = 0; i < tokens.length; i++) {
      const kw = tokens[i].toUpperCase();
      if (kw === "INCLUDE" && i + 1 < tokens.length) {
        const rel = tokens[i + 1].replace(/^['"]|['"]$/g, "").replace(/\\/g, "/");
        if (rel && rel !== "/") includes.push(rel);
        i++;
      } else if ((kw === "DIMENS" || kw === "SPECGRID") && i + 3 < tokens.length && !dims) {
        const nx = parseInt(tokens[i + 1], 10);
        const ny = parseInt(tokens[i + 2], 10);
        const nz = parseInt(tokens[i + 3], 10);
        if (nx > 0 && ny > 0 && nz > 0) dims = { nx, ny, nz };
      }
    }
    return { includes, dims };
  }

  /**
   * Inspect a single seed file (.DATA, .EGRID, .INIT, .UNRST, .SMSPEC, .UNSMRY, .PRT, etc.)
   * to predict all associated simulation companion files & INCLUDE dependencies.
   */
  function inspectSeedFile(fileName, arrayBuffer) {
    const baseName = fileName.split(/[\\/]/).pop();
    const m = baseName.match(/^(.+?)(\.[^.]+)$/);
    const stem = m ? m[1] : baseName;
    const ext = m ? m[2].toLowerCase() : "";
    let includes = [];
    let dims = null;
    if (/\.(data|inc|sch|wel)$/i.test(baseName) && arrayBuffer) {
      const dec = new TextDecoder("utf-8");
      const meta = extractDataDeckMetadata(dec.decode(arrayBuffer.slice(0, 2 * 1024 * 1024)));
      includes = meta.includes;
      dims = meta.dims;
    }
    const companionExts = [".EGRID", ".GRID", ".INIT", ".UNRST", ".RST", ".SMSPEC", ".UNSMRY", ".SMRY", ".RSM", ".CSV", ".PRT", ".MSG", ".DATA"];
    const missingCompanions = companionExts.filter(e => e.toLowerCase() !== ext);
    return { baseName, stem, stemUpper: stem.toUpperCase(), ext, includes, dims, missingCompanions };
  }

  /**
   * Smart Case Auto-Discovery & Grouping over a list of {name, relPath?, buffer} items.
   * Handles:
   *  - Case-insensitive stem matching (ALWYN_Case16.DATA == ALWYN_CASE16.EGRID)
   *  - Cross-folder linking (DATA/CASE.DATA + DATA/result_.../CASE.EGRID)
   *  - Recursive .DATA INCLUDE resolution across subdirectories
   *  - Cross-stem linking (OLYMPUS_1.DATA -> OLYMPUS_BASE.EGRID + OLYMPUS_1_PROP_*.GRDECL)
   *  - Filtering to a specific seedFileInfo when user started from 1 single file!
   */
  function discoverAndGroupCases(fileItems, seedInfo = null) {
    const dec = new TextDecoder("utf-8");
    const normPath = s => String(s || "").replace(/\\/g, "/").replace(/^\.\//, "");
    const baseOf = s => normPath(s).split("/").pop();
    const extOf = s => { const m = baseOf(s).match(/(\.[^.]+)$/); return m ? m[1].toLowerCase() : ""; };
    const stemOf = s => baseOf(s).replace(/\.[^.]+$/, "");

    // Index all files by normalized relative path (lowercased) and by basename (lowercased)
    const byRelLower = new Map();
    const byBaseLower = new Map();
    const allNormalized = [];

    for (const item of fileItems) {
      const rel = normPath(item.relPath || item.name);
      const base = baseOf(rel);
      const ext = extOf(base);
      const stem = stemOf(base);
      if (/\.\d+\.msg$/i.test(base)) continue; // skip MPI rank message logs
      const entry = { name: base, relPath: rel, ext, stem, stemUpper: stem.toUpperCase(), buffer: item.buffer };
      allNormalized.push(entry);
      byRelLower.set(rel.toLowerCase(), entry);
      if (!byBaseLower.has(base.toLowerCase())) byBaseLower.set(base.toLowerCase(), []);
      byBaseLower.get(base.toLowerCase()).push(entry);
    }

    // Recursively resolve INCLUDE references from any .DATA/.INC/.SCH file present in the set
    const resolveIncludes = (startEntry, visited = new Set()) => {
      const out = [];
      if (!startEntry || visited.has(startEntry.relPath.toLowerCase())) return out;
      visited.add(startEntry.relPath.toLowerCase());
      if (!startEntry.buffer || startEntry.buffer.byteLength > 2 * 1024 * 1024) return out;
      const { includes } = extractDataDeckMetadata(dec.decode(startEntry.buffer));
      const parentDir = startEntry.relPath.includes("/") ? startEntry.relPath.slice(0, startEntry.relPath.lastIndexOf("/")) : "";

      for (const incRaw of includes) {
        const incNorm = normPath(incRaw);
        const candPaths = [
          parentDir ? `${parentDir}/${incNorm}` : incNorm,
          incNorm
        ];
        let hit = null;
        for (const cp of candPaths) {
          if (byRelLower.has(cp.toLowerCase())) { hit = byRelLower.get(cp.toLowerCase()); break; }
        }
        if (!hit) {
          const bHits = byBaseLower.get(baseOf(incNorm).toLowerCase());
          if (bHits && bHits.length) hit = bHits[0];
        }
        if (hit && !visited.has(hit.relPath.toLowerCase())) {
          out.push(hit);
          if (/\.(data|inc|sch|wel)$/i.test(hit.name)) {
            out.push(...resolveIncludes(hit, visited));
          }
        }
      }
      return out;
    };

    const primaryExts = new Set([".egrid", ".grid", ".init", ".unrst", ".rst", ".smspec", ".unsmry", ".smry", ".rsm", ".csv"]);
    const isPrimary = e => primaryExts.has(e.ext) || /^\.x\d{4}$/.test(e.ext);

    // Group case-insensitively by stemUpper across the whole selected tree
    const groups = new Map(); // stemUpper -> { displayName, items: Map(relLower -> entry) }
    const sharedDeckFiles = [];

    for (const e of allNormalized) {
      if (e.ext === ".inc" || e.ext === ".sch" || e.ext === ".wel" || e.ext === ".grdecl") {
        sharedDeckFiles.push(e);
        continue;
      }
      if (!groups.has(e.stemUpper)) {
        groups.set(e.stemUpper, { displayName: e.stem, items: new Map() });
      }
      const g = groups.get(e.stemUpper);
      g.items.set(e.relPath.toLowerCase(), e);
      // Prefer uppercase binary stem for clean display name (e.g. ALWYN_CASE16)
      if (isPrimary(e)) g.displayName = e.stem;
    }

    // Attach recursive .DATA INCLUDEs to each group AND cross-link differently-stemmed .DATA <-> .EGRID (e.g. OLYMPUS_1.DATA -> OLYMPUS_BASE.EGRID)
    const dataOnlyGroups = [];
    const primaryGroups = [];
    for (const [key, g] of groups.entries()) {
      const vals = Array.from(g.items.values());
      const hasPrimary = vals.some(isPrimary);
      const dataEntries = vals.filter(e => e.ext === ".data");
      for (const df of dataEntries) {
        for (const inc of resolveIncludes(df)) {
          g.items.set(inc.relPath.toLowerCase(), inc);
        }
      }
      if (hasPrimary) primaryGroups.push([key, g]);
      else if (dataEntries.length) dataOnlyGroups.push([key, g]);
    }

    // Merge .DATA-only decks (like OLYMPUS_1.DATA) into a matching primary grid group (like OLYMPUS_BASE.EGRID)
    for (const [dKey, dGroup] of dataOnlyGroups) {
      let target = null;
      if (primaryGroups.length === 1) {
        target = primaryGroups[0][1];
      } else {
        const prefix = dKey.split("_")[0];
        const hit = primaryGroups.find(([pKey]) => pKey.startsWith(prefix));
        if (hit) target = hit[1];
      }
      if (target) {
        for (const [rk, rv] of dGroup.items.entries()) target.items.set(rk, rv);
        groups.delete(dKey);
      }
    }

    // Attach remaining unattached shared .INC/.GRDECL/.SCH/.WEL files if there is a single primary case
    // or matching filename prefix (e.g. SPE1_SCHEDULE.INC -> SPE1CASE1)
    for (const [gKey, g] of groups.entries()) {
      const prefix = gKey.split("_")[0].replace(/\d+$/, "");
      for (const sf of sharedDeckFiles) {
        const sfKey = sf.relPath.toLowerCase();
        if (g.items.has(sfKey)) continue;
        if (groups.size === 1 || (prefix.length >= 3 && sf.stemUpper.startsWith(prefix))) {
          g.items.set(sfKey, sf);
        }
      }
    }

    // If user started from 1 single seed file (e.g. dropped SPE1CASE1.DATA and granted folder access),
    // prioritize and return ONLY the matching case!
    let resultEntries = Array.from(groups.entries());
    if (seedInfo) {
      const exact = resultEntries.filter(([k, g]) =>
        k === seedInfo.stemUpper ||
        Array.from(g.items.values()).some(it => it.name.toLowerCase() === seedInfo.baseName.toLowerCase())
      );
      if (exact.length) resultEntries = exact;
      else {
        const prefix = seedInfo.stemUpper.split("_")[0];
        const pref = resultEntries.filter(([k]) => k.startsWith(prefix));
        if (pref.length) resultEntries = pref;
      }
    }

    return resultEntries
      .map(([, g]) => ({ name: g.displayName, items: Array.from(g.items.values()) }))
      .filter(c => c.items.some(it => isPrimary(it) || it.ext === ".grdecl" || it.ext === ".data"));
  }

  global.ClientEclParser = {
    decodeEclBinary,
    parseCaseFiles,
    extractDataDeckMetadata,
    inspectSeedFile,
    discoverAndGroupCases
  };
})(typeof window !== "undefined" ? window : globalThis);
