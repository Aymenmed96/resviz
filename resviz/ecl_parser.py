"""
Universal ECLIPSE & INTERSECT Simulation Output Parser.

Supports:
  - Binary Fortran unformatted ECLIPSE / INTERSECT outputs:
      .EGRID, .GRID        -> Grid dimensions, COORD, ZCORN, ACTNUM, GRIDUNIT
      .INIT                -> Static cell properties (PORO, PORV, PERMX/Y/Z, DX/Y/Z, DEPTH, ...)
      .UNRST, .RST, .Xnnnn -> Dynamic report steps (SEQNUM, TIME, PRESSURE, SWAT, SOIL, SGAS, RS, ...)
      .SMSPEC, .UNSMRY     -> Full 2D summary time-series vectors (F*, W*, G*, B*, ...)
  - Text / Tabular outputs:
      .SMRY, .RSM          -> ECLIPSE / INTERSECT ASCII summary tables
      .CSV                 -> INTERSECT / exported CSV summary curves
      .PRT, .MSG           -> Run print reports and diagnostic message logs
"""

from __future__ import annotations

import csv
import dataclasses
import math
import re
import struct
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

TYPE_META = {
    "INTE": (">i", 4),
    "REAL": (">f", 4),
    "DOUB": (">d", 8),
    "LOGI": (">i", 4),
    "CHAR": ("8s", 8),
    "C008": ("8s", 8),
    "MESS": ("", 0),
}

# Keywords recognized as 3D cell-level static or dynamic properties
KNOWN_STATIC_PROPS = {
    "PORO", "PORV", "PERMX", "PERMY", "PERMZ", "DX", "DY", "DZ", "DEPTH",
    "NTG", "TRANX", "TRANY", "TRANZ", "MULTX", "MULTY", "MULTZ", "FIPNUM", "SATNUM", "PVTNUM", "EQLNUM",
}
KNOWN_DYNAMIC_PROPS = {
    "PRESSURE", "SWAT", "SOIL", "SGAS", "RS", "RV", "PBUB", "TEMP", "OIL_DEN", "WAT_DEN", "GAS_DEN",
}


@dataclasses.dataclass
class EclRecord:
    keyword: str
    dtype: str
    values: List[Any]


def decode_ecl_binary(data: bytes) -> List[EclRecord]:
    """
    Decode ECLIPSE / INTERSECT big-endian (or auto-detected little-endian) Fortran
    unformatted binary records.
    """
    if len(data) < 24:
        return []

    # Auto-detect endianness from the first 4-byte Fortran record header (must be 16)
    be_len = struct.unpack_from(">i", data, 0)[0]
    le_len = struct.unpack_from("<i", data, 0)[0]
    if be_len == 16:
        endian = ">"
    elif le_len == 16:
        endian = "<"
    else:
        raise ValueError(f"Unrecognized ECLIPSE binary header marker (BE={be_len}, LE={le_len})")

    records: List[EclRecord] = []
    pos = 0
    total = len(data)

    while pos + 24 <= total:
        rec_len = struct.unpack_from(f"{endian}i", data, pos)[0]
        if rec_len != 16:
            break
        pos += 4

        kw = data[pos : pos + 8].decode("ascii", "replace").rstrip()
        count = struct.unpack_from(f"{endian}i", data, pos + 8)[0]
        dtype = data[pos + 12 : pos + 16].decode("ascii", "replace")
        pos += 16

        rec_end = struct.unpack_from(f"{endian}i", data, pos)[0]
        if rec_end != 16:
            raise ValueError(f"Header marker mismatch for '{kw}': {rec_len} != {rec_end}")
        pos += 4

        # Handle Cnnn fixed-width string types used by newer ECLIPSE / INTERSECT versions
        char_width = 8
        if len(dtype) == 4 and dtype[0] == "C" and dtype[1:].isdigit():
            char_width = int(dtype[1:])
            base_type = "CHAR"
            elem_size = char_width
        elif dtype in TYPE_META:
            base_type = dtype
            elem_size = TYPE_META[dtype][1]
        else:
            # Skip unknown type safely
            base_type = "MESS"
            elem_size = 0

        if base_type == "MESS" or count <= 0:
            records.append(EclRecord(keyword=kw, dtype=dtype, values=[]))
            continue

        values: List[Any] = []
        remaining = count
        while remaining > 0 and pos + 4 <= total:
            blk_len = struct.unpack_from(f"{endian}i", data, pos)[0]
            pos += 4
            if blk_len <= 0 or pos + blk_len + 4 > total:
                raise ValueError(f"Truncated or invalid block ({blk_len} B) in '{kw}'")
            raw_blk = data[pos : pos + blk_len]
            pos += blk_len
            blk_end = struct.unpack_from(f"{endian}i", data, pos)[0]
            if blk_end != blk_len:
                raise ValueError(f"Block trailer mismatch in '{kw}': {blk_len} != {blk_end}")
            pos += 4

            n_elems = blk_len // elem_size
            if base_type == "CHAR":
                for i in range(n_elems):
                    values.append(raw_blk[i * char_width : (i + 1) * char_width].decode("ascii", "replace").rstrip())
            elif base_type == "LOGI":
                ints = struct.unpack(f"{endian}{n_elems}i", raw_blk)
                values.extend(x != 0 for x in ints)
            elif base_type == "INTE":
                values.extend(struct.unpack(f"{endian}{n_elems}i", raw_blk))
            elif base_type == "REAL":
                values.extend(struct.unpack(f"{endian}{n_elems}f", raw_blk))
            elif base_type == "DOUB":
                values.extend(struct.unpack(f"{endian}{n_elems}d", raw_blk))

            remaining -= n_elems

        records.append(EclRecord(keyword=kw, dtype=dtype, values=values))

    return records


@dataclasses.dataclass
class Well3D:
    """3D well geometry and completion intervals (0-based i, j, k)."""
    name: str
    well_type: str              # "INJE" | "PROD" | "UNKNOWN"
    fluid: str                  # "GAS" | "WATER" | "OIL" | "UNKNOWN"
    head_i: int
    head_j: int
    completions: List[Tuple[int, int, int, str]] = dataclasses.field(default_factory=list)  # (i, j, k, status)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "name": self.name,
            "well_type": self.well_type,
            "fluid": self.fluid,
            "head_i": self.head_i,
            "head_j": self.head_j,
            "completions": [
                {"i": i, "j": j, "k": k, "status": st} for (i, j, k, st) in self.completions
            ],
        }


@dataclasses.dataclass
class LoadedSimulationCase:
    """In-memory representation of an imported ECLIPSE or INTERSECT simulation case."""
    case_id: str
    name: str
    source_format: str          # "ECLIPSE/INTERSECT Binary" | "ASCII/CSV Summary"
    source_dir: str
    files: List[str]
    nx: int = 0
    ny: int = 0
    nz: int = 0
    unit_system: str = "METRIC"
    actnum: List[int] = dataclasses.field(default_factory=list)
    # Per-cell geometry centers (x, y, z) and sizes (dx, dy, dz) in active/full order
    cell_centers: List[Tuple[float, float, float]] = dataclasses.field(default_factory=list)
    cell_sizes: List[Tuple[float, float, float]] = dataclasses.field(default_factory=list)
    # Exact Corner-Point Grid (CPG) pillar & corner-depth arrays when loaded from .EGRID/.GRID
    coord: Optional[List[float]] = None
    zcorn: Optional[List[float]] = None
    static_props: Dict[str, List[float]] = dataclasses.field(default_factory=dict)
    # Dynamic steps: list of {"seqnum": int, "time_days": float, "props": {name: list[float]}}
    dynamic_steps: List[Dict[str, Any]] = dataclasses.field(default_factory=list)
    # 3D Well definitions & completions
    wells_3d: List[Well3D] = dataclasses.field(default_factory=list)
    # 2D Summary vectors: vector_key -> list[float], plus unit map
    summary_vectors: Dict[str, List[float]] = dataclasses.field(default_factory=dict)
    summary_units: Dict[str, str] = dataclasses.field(default_factory=dict)
    logs: Dict[str, str] = dataclasses.field(default_factory=dict)

    def has_3d(self) -> bool:
        return self.nx > 0 and self.ny > 0 and self.nz > 0 and len(self.cell_centers) > 0

    def has_2d(self) -> bool:
        return len(self.summary_vectors) > 1

    def to_metadata(self) -> Dict[str, Any]:
        dyn_names: List[str] = []
        if self.dynamic_steps:
            dyn_names = sorted(self.dynamic_steps[0]["props"].keys())
        times = [{"seqnum": s["seqnum"], "time_days": round(s["time_days"], 3)} for s in self.dynamic_steps]

        # Group summary vectors by category for clean UI browsing
        groups: Dict[str, List[str]] = {"Field": [], "Wells": [], "Other": []}
        wells: Dict[str, List[str]] = {}
        for k in self.summary_vectors.keys():
            if k == "TIME":
                continue
            if ":" in k:
                kw, wg = k.split(":", 1)
                if kw.startswith("W"):
                    wells.setdefault(wg, []).append(k)
                    groups["Wells"].append(k)
                else:
                    groups["Other"].append(k)
            elif k.startswith("F"):
                groups["Field"].append(k)
            else:
                groups["Other"].append(k)

        return {
            "case_id": self.case_id,
            "name": self.name,
            "source_format": self.source_format,
            "source_dir": self.source_dir,
            "files": self.files,
            "has_3d": self.has_3d(),
            "has_2d": self.has_2d(),
            "unit_system": self.unit_system,
            "grid": {
                "nx": self.nx,
                "ny": self.ny,
                "nz": self.nz,
                "ncells": self.nx * self.ny * self.nz,
                "nactive": sum(1 for a in self.actnum if a),
            },
            "static_properties": sorted(self.static_props.keys()),
            "dynamic_properties": dyn_names,
            "timesteps": times,
            "summary_count": len(self.summary_vectors),
            "summary_groups": groups,
            "wells": {w: sorted(vs) for w, vs in sorted(wells.items())},
            "wells_3d": [w.to_dict() for w in self.wells_3d],
            "summary_units": self.summary_units,
            "log_files": sorted(self.logs.keys()),
        }


def _expand_active_to_full(values: List[float], actnum: List[int], ncells: int) -> List[float]:
    """Map active-cell-only ECLIPSE arrays back onto full (nx*ny*nz) grid indices."""
    if len(values) == ncells:
        return [float(v) for v in values]
    n_act = sum(1 for a in actnum if a)
    if len(values) == n_act and len(actnum) == ncells:
        full = [math.nan] * ncells
        ai = 0
        for idx, active in enumerate(actnum):
            if active:
                full[idx] = float(values[ai])
                ai += 1
        return full
    # Fallback: pad or slice
    out = [float(v) for v in values[:ncells]]
    if len(out) < ncells:
        out.extend([math.nan] * (ncells - len(out)))
    return out


def _compute_geometry_from_egrid(
    nx: int, ny: int, nz: int, coord: List[float], zcorn: List[float]
) -> Tuple[List[Tuple[float, float, float]], List[Tuple[float, float, float]]]:
    """Extract cell centers (x, y, z) and bounding sizes (dx, dy, dz) from ECLIPSE COORD + ZCORN."""
    ncells = nx * ny * nz
    centers: List[Tuple[float, float, float]] = [(0.0, 0.0, 0.0)] * ncells
    sizes: List[Tuple[float, float, float]] = [(1.0, 1.0, 1.0)] * ncells

    def pillar_xy_at_z(pi: int, pj: int, z: float) -> Tuple[float, float]:
        base = 6 * (pi + (nx + 1) * pj)
        x1, y1, z1, x2, y2, z2 = coord[base : base + 6]
        if abs(z2 - z1) < 1e-9:
            return x1, y1
        t = (z - z1) / (z2 - z1)
        return x1 + t * (x2 - x1), y1 + t * (y2 - y1)

    # ZCORN layout: 8 corners per cell in ECLIPSE ordering
    nx2 = 2 * nx
    ny2 = 2 * ny
    layer_stride = nx2 * ny2

    for k in range(nz):
        z_top_base = (2 * k) * layer_stride
        z_bot_base = (2 * k + 1) * layer_stride
        for j in range(ny):
            for i in range(nx):
                c = i + nx * (j + ny * k)
                # 4 top corners, 4 bottom corners
                z00t = zcorn[z_top_base + (2 * j) * nx2 + (2 * i)]
                z10t = zcorn[z_top_base + (2 * j) * nx2 + (2 * i + 1)]
                z01t = zcorn[z_top_base + (2 * j + 1) * nx2 + (2 * i)]
                z11t = zcorn[z_top_base + (2 * j + 1) * nx2 + (2 * i + 1)]

                z00b = zcorn[z_bot_base + (2 * j) * nx2 + (2 * i)]
                z10b = zcorn[z_bot_base + (2 * j) * nx2 + (2 * i + 1)]
                z01b = zcorn[z_bot_base + (2 * j + 1) * nx2 + (2 * i)]
                z11b = zcorn[z_bot_base + (2 * j + 1) * nx2 + (2 * i + 1)]

                zt = 0.25 * (z00t + z10t + z01t + z11t)
                zb = 0.25 * (z00b + z10b + z01b + z11b)
                zc = 0.5 * (zt + zb)
                dz = max(1e-3, abs(zb - zt))

                x00, y00 = pillar_xy_at_z(i, j, zc)
                x10, y10 = pillar_xy_at_z(i + 1, j, zc)
                x01, y01 = pillar_xy_at_z(i, j + 1, zc)
                x11, y11 = pillar_xy_at_z(i + 1, j + 1, zc)

                xc = 0.25 * (x00 + x10 + x01 + x11)
                yc = 0.25 * (y00 + y10 + y01 + y11)
                dx = max(1e-3, 0.5 * (math.hypot(x10 - x00, y10 - y00) + math.hypot(x11 - x01, y11 - y01)))
                dy = max(1e-3, 0.5 * (math.hypot(x01 - x00, y01 - y00) + math.hypot(x11 - x10, y11 - y10)))

                centers[c] = (xc, yc, zc)
                sizes[c] = (dx, dy, dz)

    return centers, sizes


def _compute_geometry_from_dx_dy_dz(
    nx: int, ny: int, nz: int,
    dx_arr: Optional[List[float]],
    dy_arr: Optional[List[float]],
    dz_arr: Optional[List[float]],
    depth_arr: Optional[List[float]],
) -> Tuple[List[Tuple[float, float, float]], List[Tuple[float, float, float]]]:
    ncells = nx * ny * nz
    dx = dx_arr if (dx_arr and len(dx_arr) == ncells) else [50.0] * ncells
    dy = dy_arr if (dy_arr and len(dy_arr) == ncells) else [50.0] * ncells
    dz = dz_arr if (dz_arr and len(dz_arr) == ncells) else [10.0] * ncells

    x_centers = [0.0] * nx
    acc = 0.0
    for i in range(nx):
        w = dx[i] if not math.isnan(dx[i]) else 50.0
        x_centers[i] = acc + 0.5 * w
        acc += w

    y_centers = [0.0] * ny
    acc = 0.0
    for j in range(ny):
        w = dy[j * nx] if not math.isnan(dy[j * nx]) else 50.0
        y_centers[j] = acc + 0.5 * w
        acc += w

    centers: List[Tuple[float, float, float]] = [(0.0, 0.0, 0.0)] * ncells
    sizes: List[Tuple[float, float, float]] = [(50.0, 50.0, 10.0)] * ncells
    for k in range(nz):
        for j in range(ny):
            for i in range(nx):
                c = i + nx * (j + ny * k)
                dxi = dx[c] if not math.isnan(dx[c]) else 50.0
                dyi = dy[c] if not math.isnan(dy[c]) else 50.0
                dzi = dz[c] if not math.isnan(dz[c]) else 10.0
                zc = depth_arr[c] if (depth_arr and c < len(depth_arr) and not math.isnan(depth_arr[c])) else (k + 0.5) * dzi
                centers[c] = (x_centers[i], y_centers[j], zc)
                sizes[c] = (max(1e-3, dxi), max(1e-3, dyi), max(1e-3, dzi))
    return centers, sizes


def _parse_smry_or_csv(path: Path) -> Tuple[Dict[str, List[float]], Dict[str, str]]:
    """Parse ASCII .SMRY/.RSM tables or INTERSECT/generic .CSV summary files."""
    text = path.read_text(encoding="utf-8", errors="replace")
    vectors: Dict[str, List[float]] = {}
    units: Dict[str, str] = {}

    if path.suffix.lower() == ".csv":
        reader = csv.reader(text.splitlines())
        rows = [r for r in reader if r and any(c.strip() for c in r)]
        if len(rows) < 2:
            return vectors, units
        headers = [h.strip() for h in rows[0]]
        start_idx = 1
        # Check if row 1 is a units row (non-numeric)
        try:
            float(rows[1][0])
        except ValueError:
            for h, u in zip(headers, rows[1]):
                units[h] = u.strip()
            start_idx = 2
        for h in headers:
            vectors[h] = []
        for r in rows[start_idx:]:
            if len(r) < len(headers):
                continue
            try:
                vals = [float(x) for x in r[: len(headers)]]
            except ValueError:
                continue
            for h, v in zip(headers, vals):
                vectors[h].append(v)
        return vectors, units

    # ECLIPSE .SMRY / .RSM whitespace table
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    header_idx: Optional[int] = None
    for idx, ln in enumerate(lines):
        if ln.upper().startswith("TIME"):
            header_idx = idx
            break
    if header_idx is None:
        return vectors, units

    headers = lines[header_idx].split()
    data_start = header_idx + 1
    if data_start < len(lines) and not re.match(r"^[+-]?\d", lines[data_start]):
        unit_toks = lines[data_start].split()
        if len(unit_toks) == len(headers):
            for h, u in zip(headers, unit_toks):
                units[h] = "" if u == "-" else u
        data_start += 1
    while data_start < len(lines) and set(lines[data_start]) <= {"-", "="}:
        data_start += 1

    for h in headers:
        vectors[h] = []
    for ln in lines[data_start:]:
        toks = ln.split()
        if len(toks) < len(headers):
            continue
        try:
            vals = [float(x) for x in toks[: len(headers)]]
        except ValueError:
            continue
        for h, v in zip(headers, vals):
            vectors[h].append(v)
    return vectors, units


def discover_cases_in_directory(directory: Path) -> List[Tuple[str, List[Path]]]:
    """
    Scan a directory (and immediate subdirectories) for ECLIPSE/INTERSECT case stems.
    Returns list of (case_name, [matching_files]).
    """
    directory = directory.resolve()
    if not directory.exists():
        raise FileNotFoundError(f"Directory does not exist: {directory}")

    recognized_exts = {
        ".egrid", ".grid", ".init", ".unrst", ".rst", ".smspec", ".unsmry",
        ".smry", ".rsm", ".csv", ".prt", ".msg", ".data", ".inc",
    }
    xrst_re = re.compile(r"^\.x\d{4}$", re.IGNORECASE)

    grouped: Dict[Tuple[Path, str], List[Path]] = {}
    search_dirs = [directory] + [p for p in sorted(directory.iterdir()) if p.is_dir() and not p.name.startswith(".")]

    for d in search_dirs:
        for f in sorted(d.iterdir()):
            if not f.is_file():
                continue
            ext = f.suffix.lower()
            if ext in recognized_exts or xrst_re.match(ext):
                stem = f.stem
                # Skip our own comparison export json/svg/html files
                if stem.startswith("spe1_comparison"):
                    continue
                grouped.setdefault((d, stem), []).append(f)

    result: List[Tuple[str, List[Path]]] = []
    for (_d, stem), flist in sorted(grouped.items(), key=lambda kv: (str(kv[0][0]), kv[0][1])):
        # Require at least one real grid/init/restart/summary file
        exts = {p.suffix.lower() for p in flist}
        if exts & {".egrid", ".grid", ".init", ".unrst", ".rst", ".smspec", ".unsmry", ".smry", ".rsm", ".csv"}:
            result.append((stem, flist))
    return result


def _extract_wells_from_restart_records(recs: List[EclRecord], nx: int, ny: int, nz: int) -> List[Well3D]:
    """
    Parse standard ECLIPSE / INTERSECT binary well records from .UNRST / .RST per report step:
      INTEHEAD[16]=NWELLS, [17]=NCWMAX, [24]=NIWELZ, [27]=NZWELZ, [32]=NICONZ
      ZWEL (CHAR/Cnnn): well names (stride NZWELZ, name at slot 0)
      IWEL (INTE): well head I (idx 0), J (idx 1), ncomp (idx 4), well_type (idx 6: 1=PROD, 2=OIL INJ, 3=WAT INJ, 4=GAS INJ)
      ICON (INTE): completion I (idx 1), J (idx 2), K (idx 3), status (idx 5: >0 OPEN)
    """
    steps: List[Dict[str, Any]] = []
    cur: Dict[str, Any] = {"ih": None, "zwel": None, "iwel": None, "icon": None}

    for r in recs:
        if r.keyword == "SEQNUM" or (r.keyword == "INTEHEAD" and cur["ih"] and cur["zwel"]):
            if cur["ih"] and cur["zwel"] and cur["iwel"] and cur["icon"]:
                steps.append(cur)
            cur = {"ih": None, "zwel": None, "iwel": None, "icon": None}
        if r.keyword == "INTEHEAD" and len(r.values) >= 34:
            cur["ih"] = [int(v) for v in r.values]
        elif r.keyword == "ZWEL" and r.values:
            cur["zwel"] = [str(v).strip() for v in r.values]
        elif r.keyword == "IWEL" and r.values:
            cur["iwel"] = [int(v) for v in r.values]
        elif r.keyword == "ICON" and r.values:
            cur["icon"] = [int(v) for v in r.values]
    if cur["ih"] and cur["zwel"] and cur["iwel"] and cur["icon"]:
        steps.append(cur)

    if not steps:
        return []

    wells_by_name: Dict[str, Well3D] = {}
    for st in steps:
        intehead = st["ih"]
        zwel = st["zwel"]
        iwel = st["iwel"]
        icon = st["icon"]

        nwells = intehead[16]
        ncwmax = max(1, intehead[17])
        niwelz = max(1, intehead[24])
        nzwelz = max(1, intehead[27])
        niconz = max(1, intehead[32])
        if nwells <= 0:
            continue

        for w in range(nwells):
            if w * nzwelz >= len(zwel) or (w + 1) * niwelz > len(iwel):
                break
            wname = zwel[w * nzwelz].strip()
            if not wname:
                continue
            iw = iwel[w * niwelz : (w + 1) * niwelz]
            raw_hi = iw[0]
            raw_hj = iw[1]
            ncomp = max(0, min(ncwmax, iw[4])) if len(iw) > 4 else 0
            wtype_code = abs(iw[6]) if len(iw) > 6 else 1
            if wtype_code == 1:
                wtype, fluid = "PROD", "OIL"
            elif wtype_code == 2:
                wtype, fluid = "INJE", "OIL"
            elif wtype_code in (3, 5):
                wtype, fluid = "INJE", "WATER"
            elif wtype_code == 4:
                wtype, fluid = "INJE", "GAS"
            else:
                wtype, fluid = "UNKNOWN", "UNKNOWN"

            comps: List[Tuple[int, int, int, str]] = []
            for c in range(ncomp):
                base = (w * ncwmax + c) * niconz
                if base + 6 > len(icon):
                    break
                if icon[base + 1] <= 0 and icon[base + 2] <= 0 and icon[base + 3] <= 0:
                    continue
                ci = max(0, min(nx - 1, icon[base + 1] - 1)) if nx > 0 else max(0, icon[base + 1] - 1)
                cj = max(0, min(ny - 1, icon[base + 2] - 1)) if ny > 0 else max(0, icon[base + 2] - 1)
                ck = max(0, min(nz - 1, icon[base + 3] - 1)) if nz > 0 else max(0, icon[base + 3] - 1)
                status = "OPEN" if icon[base + 5] > 0 else "SHUT"
                comps.append((ci, cj, ck, status))

            hi = (max(0, min(nx - 1, raw_hi - 1)) if nx > 0 else max(0, raw_hi - 1)) if raw_hi > 0 else (comps[0][0] if comps else 0)
            hj = (max(0, min(ny - 1, raw_hj - 1)) if ny > 0 else max(0, raw_hj - 1)) if raw_hj > 0 else (comps[0][1] if comps else 0)
            wells_by_name[wname] = Well3D(name=wname, well_type=wtype, fluid=fluid, head_i=hi, head_j=hj, completions=comps)
    return list(wells_by_name.values())


def _extract_wells_from_deck(deck_path: Path, nx: int, ny: int, nz: int) -> List[Well3D]:
    """Parse WELSPECS, COMPDAT, WCONPROD, WCONINJE from an ECLIPSE .DATA/.INC deck (with INCLUDEs)."""
    tok_re = re.compile(r"'[^']*'|\"[^\"]*\"|/|[A-Za-z0-9_.*+-]+")
    visited = set()

    def _tokenize(p: Path, root_dir: Path) -> List[str]:
        rp = p.resolve()
        if rp in visited or not rp.exists():
            return []
        visited.add(rp)
        lines = []
        for ln in rp.read_text(encoding="utf-8", errors="replace").splitlines():
            lines.append(ln.split("--", 1)[0])
        toks = tok_re.findall("\n".join(lines))
        out: List[str] = []
        idx = 0
        while idx < len(toks):
            if toks[idx].upper() == "INCLUDE" and idx + 1 < len(toks):
                inc = toks[idx + 1].strip("'\"")
                idx += 2
                if idx < len(toks) and toks[idx] == "/":
                    idx += 1
                cand = root_dir / inc
                if not cand.exists():
                    cand = rp.parent / inc
                out.extend(_tokenize(cand, root_dir))
            else:
                out.append(toks[idx])
                idx += 1
        return out

    def _expand(tok: str) -> List[Optional[str]]:
        if (tok.startswith("'") and tok.endswith("'")) or (tok.startswith('"') and tok.endswith('"')):
            return [tok[1:-1]]
        if "*" in tok:
            l, r = tok.split("*", 1)
            if l.isdigit():
                return [r if r != "" else None] * int(l)
        return [tok]

    def _read_table(toks: List[str], i: int) -> Tuple[List[List[Optional[str]]], int]:
        recs: List[List[Optional[str]]] = []
        while i < len(toks):
            if toks[i] == "/":
                i += 1
                break
            rec: List[Optional[str]] = []
            while i < len(toks) and toks[i] != "/":
                rec.extend(_expand(toks[i]))
                i += 1
            if i < len(toks) and toks[i] == "/":
                i += 1
            if not rec:
                break
            recs.append(rec)
        return recs, i

    tokens = _tokenize(deck_path, deck_path.parent)
    wells_map: Dict[str, Well3D] = {}
    i = 0
    while i < len(tokens):
        kw = tokens[i].upper()
        i += 1
        if kw == "WELSPECS":
            recs, i = _read_table(tokens, i)
            for rec in recs:
                name = str(rec[0] or "WELL").strip("'\"")
                wi = max(0, int(float(rec[2])) - 1) if len(rec) > 2 and rec[2] else 0
                wj = max(0, int(float(rec[3])) - 1) if len(rec) > 3 and rec[3] else 0
                phase = str(rec[5] or "OIL").upper() if len(rec) > 5 and rec[5] else "OIL"
                wells_map[name] = Well3D(name=name, well_type="UNKNOWN", fluid=phase, head_i=wi, head_j=wj)
        elif kw == "COMPDAT":
            recs, i = _read_table(tokens, i)
            for rec in recs:
                name = str(rec[0] or "WELL").strip("'\"")
                existing = wells_map.get(name)
                ci = max(0, int(float(rec[1])) - 1) if len(rec) > 1 and rec[1] else (existing.head_i if existing else 0)
                cj = max(0, int(float(rec[2])) - 1) if len(rec) > 2 and rec[2] else (existing.head_j if existing else 0)
                k1 = max(0, int(float(rec[3])) - 1) if len(rec) > 3 and rec[3] else 0
                k2 = max(0, int(float(rec[4])) - 1) if len(rec) > 4 and rec[4] else k1
                st = str(rec[5] or "OPEN").upper() if len(rec) > 5 and rec[5] else "OPEN"
                w = wells_map.setdefault(name, Well3D(name=name, well_type="UNKNOWN", fluid="OIL", head_i=ci, head_j=cj))
                for ck in range(k1, k2 + 1):
                    tup = (min(nx - 1, ci) if nx else ci, min(ny - 1, cj) if ny else cj, min(nz - 1, ck) if nz else ck, st)
                    if tup not in w.completions:
                        w.completions.append(tup)
        elif kw == "WCONINJE":
            recs, i = _read_table(tokens, i)
            for rec in recs:
                name = str(rec[0] or "").strip("'\"")
                fluid = str(rec[1] or "WATER").upper() if len(rec) > 1 and rec[1] else "WATER"
                if name in wells_map:
                    wells_map[name].well_type = "INJE"
                    wells_map[name].fluid = fluid
        elif kw == "WCONPROD":
            recs, i = _read_table(tokens, i)
            for rec in recs:
                name = str(rec[0] or "").strip("'\"")
                if name in wells_map:
                    wells_map[name].well_type = "PROD"

    for w in wells_map.values():
        if w.well_type == "UNKNOWN":
            if re.match(r"^(INJ|WI|GI)", w.name, re.I) or w.fluid in ("WATER", "GAS"):
                w.well_type = "INJE"
            elif re.match(r"^(PROD|OP|GP)", w.name, re.I) or w.fluid == "OIL":
                w.well_type = "PROD"

    return list(wells_map.values())


def load_simulation_case(case_id: str, case_name: str, files: List[Path], source_dir: str) -> LoadedSimulationCase:
    """Parse all provided ECLIPSE / INTERSECT output files into one LoadedSimulationCase."""
    case = LoadedSimulationCase(
        case_id=case_id,
        name=case_name,
        source_format="ECLIPSE/INTERSECT Binary",
        source_dir=source_dir,
        files=sorted(f.name for f in files),
    )

    by_ext: Dict[str, Path] = {}
    step_rst_files: List[Path] = []
    for f in files:
        ext = f.suffix.lower()
        if re.match(r"^\.x\d{4}$", ext):
            step_rst_files.append(f)
        else:
            by_ext[ext] = f

    coord_arr: Optional[List[float]] = None
    zcorn_arr: Optional[List[float]] = None

    # 1. Grid (.EGRID or .GRID)
    grid_file = by_ext.get(".egrid") or by_ext.get(".grid")
    if grid_file is not None:
        recs = decode_ecl_binary(grid_file.read_bytes())
        for r in recs:
            if r.keyword == "GRIDUNIT" and r.values:
                u = str(r.values[0]).upper()
                case.unit_system = "FIELD" if "FEET" in u or "FT" in u else "METRIC"
            elif r.keyword == "GRIDHEAD" and len(r.values) >= 4:
                case.nx, case.ny, case.nz = int(r.values[1]), int(r.values[2]), int(r.values[3])
            elif r.keyword == "COORD":
                coord_arr = [float(v) for v in r.values]
            elif r.keyword == "ZCORN":
                zcorn_arr = [float(v) for v in r.values]
            elif r.keyword == "ACTNUM":
                case.actnum = [int(v) for v in r.values]

    # 2. Static properties (.INIT) — with Dual-Porosity / Dual-Perm PORV mask support
    init_file = by_ext.get(".init")
    if init_file is not None:
        recs = decode_ecl_binary(init_file.read_bytes())
        raw_init: Dict[str, List[float]] = {}
        init_nz = 0
        init_nactive = 0
        for r in recs:
            if r.keyword == "INTEHEAD" and len(r.values) >= 12:
                if case.nx == 0:
                    case.nx, case.ny, case.nz = int(r.values[8]), int(r.values[9]), int(r.values[10])
                init_nz = int(r.values[10])
                init_nactive = int(r.values[11])
                if int(r.values[2]) == 2:
                    case.unit_system = "FIELD"
                elif int(r.values[2]) == 1:
                    case.unit_system = "METRIC"
            elif r.dtype in ("REAL", "DOUB", "INTE") and r.keyword not in ("INTEHEAD", "DOUBHEAD", "LOGIHEAD", "TABDIMS"):
                if r.keyword in KNOWN_STATIC_PROPS or (case.nx > 0 and len(r.values) in (case.nx * case.ny * case.nz, 2 * case.nx * case.ny * case.nz, sum(1 for a in case.actnum if a), init_nactive)):
                    raw_init[r.keyword] = [float(v) for v in r.values]

        ncells = case.nx * case.ny * case.nz
        if ncells > 0:
            if not case.actnum:
                case.actnum = [1] * ncells
            porv = raw_init.get("PORV")
            if porv and len(porv) == 2 * ncells and init_nz == 2 * case.nz:
                case.source_format = "ECLIPSE Dual-Perm Binary"
                case.static_props["PORV"] = porv[:ncells]
                case.static_props["PORV_FRAC"] = porv[ncells : 2 * ncells]
                frac_keep = {"PORO", "PERMX", "PERMY", "PERMZ", "NTG"}
                for k, vals in raw_init.items():
                    if k == "PORV":
                        continue
                    if len(vals) == init_nactive:
                        mat = [math.nan] * ncells
                        frac = [math.nan] * ncells if k in frac_keep else None
                        ai = 0
                        for idx in range(ncells):
                            if porv[idx] > 0.0 and ai < len(vals):
                                mat[idx] = vals[ai]
                                ai += 1
                        for idx in range(ncells):
                            if porv[ncells + idx] > 0.0 and ai < len(vals):
                                v = vals[ai]
                                ai += 1
                                if frac is not None:
                                    frac[idx] = v
                        case.static_props[k] = mat
                        if frac is not None:
                            case.static_props[f"{k}_FRAC"] = frac
                    else:
                        case.static_props[k] = _expand_active_to_full(vals, case.actnum, ncells)
            else:
                for k, vals in raw_init.items():
                    case.static_props[k] = _expand_active_to_full(vals, case.actnum, ncells)

    # 3. Dynamic Restart (.UNRST, or .RST, or .Xnnnn)
    ncells = case.nx * case.ny * case.nz
    unrst_file = by_ext.get(".unrst") or by_ext.get(".rst")
    restart_sources: List[Path] = [unrst_file] if unrst_file is not None else sorted(step_rst_files)

    all_restart_recs: List[EclRecord] = []
    for rpath in restart_sources:
        recs = decode_ecl_binary(rpath.read_bytes())
        all_restart_recs.extend(recs)
        current_step: Optional[Dict[str, Any]] = None
        for r in recs:
            if r.keyword == "SEQNUM":
                if current_step is not None:
                    case.dynamic_steps.append(current_step)
                seq = int(r.values[0]) if r.values else len(case.dynamic_steps)
                current_step = {"seqnum": seq, "time_days": 0.0, "props": {}}
            elif r.keyword == "INTEHEAD" and len(r.values) >= 12:
                if current_step is None:
                    current_step = {"seqnum": len(case.dynamic_steps), "time_days": 0.0, "props": {}}
                if case.nx == 0:
                    case.nx, case.ny, case.nz = int(r.values[8]), int(r.values[9]), int(r.values[10])
                    ncells = case.nx * case.ny * case.nz
                    if not case.actnum:
                        case.actnum = [1] * ncells
            elif r.keyword == "DOUBHEAD" and r.values and current_step is not None:
                current_step["time_days"] = float(r.values[0])
            elif r.keyword == "ENDSOL":
                if current_step is not None:
                    case.dynamic_steps.append(current_step)
                    current_step = None
            elif current_step is not None and r.dtype in ("REAL", "DOUB") and ncells > 0:
                if r.keyword in KNOWN_DYNAMIC_PROPS or len(r.values) in (ncells, sum(case.actnum)):
                    current_step["props"][r.keyword] = _expand_active_to_full(
                        [float(v) for v in r.values], case.actnum or [1] * ncells, ncells
                    )
        if current_step is not None and current_step["props"]:
            case.dynamic_steps.append(current_step)

    # Extract 3D well trajectories & completions:
    # Priority 1: Binary .UNRST/.RST ZWEL + IWEL + ICON (ECLIPSE & INTERSECT standard)
    if all_restart_recs:
        case.wells_3d = _extract_wells_from_restart_records(all_restart_recs, case.nx, case.ny, case.nz)

    # Compute 3D cell geometry
    ncells = case.nx * case.ny * case.nz
    if ncells > 0:
        if not case.actnum:
            case.actnum = [1] * ncells
        if coord_arr and zcorn_arr and len(zcorn_arr) == 8 * ncells:
            case.coord = coord_arr
            case.zcorn = zcorn_arr
            case.cell_centers, case.cell_sizes = _compute_geometry_from_egrid(
                case.nx, case.ny, case.nz, coord_arr, zcorn_arr
            )
        else:
            case.cell_centers, case.cell_sizes = _compute_geometry_from_dx_dy_dz(
                case.nx,
                case.ny,
                case.nz,
                case.static_props.get("DX"),
                case.static_props.get("DY"),
                case.static_props.get("DZ"),
                case.static_props.get("DEPTH"),
            )
        # Synthesize geometric static properties so .EGRID-only uploads always render immediately
        if "DEPTH" not in case.static_props:
            case.static_props["DEPTH"] = [c[2] for c in case.cell_centers]
        if "DZ" not in case.static_props:
            case.static_props["DZ"] = [s[2] for s in case.cell_sizes]
        if "K_LAYER" not in case.static_props:
            layer_size = case.nx * case.ny
            case.static_props["K_LAYER"] = [float((idx // layer_size) + 1) for idx in range(ncells)]

    # 4. 2D Summary (.SMSPEC + .UNSMRY, falling back to .SMRY / .RSM / .CSV)
    smspec_file = by_ext.get(".smspec")
    unsmry_file = by_ext.get(".unsmry")
    if smspec_file is not None and unsmry_file is not None:
        spec_recs = {r.keyword: r.values for r in decode_ecl_binary(smspec_file.read_bytes())}
        kws = spec_recs.get("KEYWORDS", [])
        wgs = spec_recs.get("WGNAMES", [":+:+:+:+"] * len(kws))
        u_list = spec_recs.get("UNITS", [""] * len(kws))
        keys: List[str] = []
        for kw, wg, unit in zip(kws, wgs, u_list):
            wg_s = str(wg).strip()
            key = f"{kw}:{wg_s}" if (wg_s and wg_s != ":+:+:+:+" and not (kw.startswith("F") and wg_s.upper() == "FIELD")) else kw
            keys.append(key)
            case.summary_vectors[key] = []
            case.summary_units[key] = str(unit).strip()

        for rec in decode_ecl_binary(unsmry_file.read_bytes()):
            if rec.keyword == "PARAMS":
                for key, val in zip(keys, rec.values):
                    case.summary_vectors[key].append(float(val))
    else:
        ascii_smry = by_ext.get(".smry") or by_ext.get(".rsm") or by_ext.get(".csv")
        if ascii_smry is not None:
            case.source_format = f"ASCII/CSV ({ascii_smry.suffix.upper()})"
            case.summary_vectors, case.summary_units = _parse_smry_or_csv(ascii_smry)

    # 5. Logs (.PRT, .MSG)
    for log_ext in (".prt", ".msg"):
        lf = by_ext.get(log_ext)
        if lf is not None:
            case.logs[lf.name] = lf.read_text(encoding="utf-8", errors="replace")[:200_000]

    # Priority 2 for 3D Wells: sibling .DATA deck or Master Deck referenced in .PRT
    if not case.wells_3d and case.nx > 0:
        deck_candidate = by_ext.get(".data")
        if deck_candidate is None:
            for log_txt in case.logs.values():
                m = re.search(r"Master Deck\s*:\s*([^\r\n]+)", log_txt)
                if m:
                    cand = Path(m.group(1).strip())
                    if cand.exists():
                        deck_candidate = cand
                        break
        if deck_candidate is not None and deck_candidate.exists():
            try:
                case.wells_3d = _extract_wells_from_deck(deck_candidate, case.nx, case.ny, case.nz)
            except Exception:
                pass

    return case
