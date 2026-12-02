"""
ResViz Web Server & REST API (Zero External Dependencies - Python Stdlib).

Endpoints:
  GET    /                          -> Interactive 3D & 2D Web Dashboard
  GET    /static/<file>             -> Frontend assets (app.js, viewer3d.js, charts2d.js, styles.css)
  GET    /api/cases                 -> List all loaded simulation cases & metadata
  POST   /api/load-dir              -> Scan & import all ECLIPSE/INTERSECT cases from a local directory
  POST   /api/upload                -> Upload simulation files directly from the browser (JSON base64 batch)
  DELETE /api/case/<case_id>        -> Remove a loaded case from memory
  GET    /api/case/<case_id>/grid   -> Compact 3D geometry payload (nx, ny, nz, actnum, centers, sizes)
  GET    /api/case/<case_id>/prop   -> 3D property array (?name=PRESSURE&step=10&kind=dynamic|static)
  GET    /api/case/<case_id>/summary-> 2D summary vectors (?vectors=TIME,FPR,WOPR:PROD or all)
  GET    /api/case/<case_id>/logs   -> .PRT / .MSG log texts
"""

from __future__ import annotations

import base64
import json
import math
import mimetypes
import shutil
import struct
import tempfile
import threading
import urllib.parse
import uuid
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional

from .ecl_parser import (
    LoadedSimulationCase,
    discover_cases_in_directory,
    load_simulation_case,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT_DIR / "static"


class CaseRegistry:
    """Thread-safe registry holding loaded ECLIPSE / INTERSECT simulation cases."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cases: Dict[str, LoadedSimulationCase] = {}
        self._upload_root = Path(tempfile.mkdtemp(prefix="resviz_uploads_"))

    def load_directory(self, directory: Path) -> List[Dict[str, Any]]:
        discovered = discover_cases_in_directory(directory)
        loaded_meta: List[Dict[str, Any]] = []
        for stem, flist in discovered:
            # Deduplicate by (source_dir, stem)
            src_dir = str(flist[0].parent)
            cid = f"{stem}_{uuid.uuid5(uuid.NAMESPACE_URL, src_dir + '/' + stem).hex[:6]}"
            case = load_simulation_case(cid, stem, flist, src_dir)
            with self._lock:
                self._cases[cid] = case
            loaded_meta.append(case.to_metadata())
        return loaded_meta

    def load_uploaded_files(self, case_name: str, files_b64: List[Dict[str, str]]) -> List[Dict[str, Any]]:
        batch_dir = self._upload_root / f"{case_name}_{uuid.uuid4().hex[:6]}"
        batch_dir.mkdir(parents=True, exist_ok=True)
        saved: List[Path] = []
        for item in files_b64:
            fname = Path(item["name"]).name  # strip any directory traversal
            raw = base64.b64decode(item["content_b64"])
            dst = batch_dir / fname
            dst.write_bytes(raw)
            saved.append(dst)

        # Group uploaded files by stem (or single case if mixed)
        discovered = discover_cases_in_directory(batch_dir)
        if not discovered:
            cid = f"{case_name}_{uuid.uuid4().hex[:6]}"
            case = load_simulation_case(cid, case_name, saved, "Browser Upload")
            with self._lock:
                self._cases[cid] = case
            return [case.to_metadata()]

        metas: List[Dict[str, Any]] = []
        for stem, flist in discovered:
            cid = f"{stem}_{uuid.uuid4().hex[:6]}"
            case = load_simulation_case(cid, stem, flist, "Browser Upload")
            with self._lock:
                self._cases[cid] = case
            metas.append(case.to_metadata())
        return metas

    def list_metadata(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [c.to_metadata() for c in self._cases.values()]

    def get(self, case_id: str) -> Optional[LoadedSimulationCase]:
        with self._lock:
            return self._cases.get(case_id)

    def remove(self, case_id: str) -> bool:
        with self._lock:
            return self._cases.pop(case_id, None) is not None

    def cleanup(self) -> None:
        shutil.rmtree(self._upload_root, ignore_errors=True)


def _clean_floats(vals: List[float]) -> List[Optional[float]]:
    return [None if (v is None or math.isnan(v) or math.isinf(v)) else round(float(v), 5) for v in vals]


def make_handler(registry: CaseRegistry):
    class ResVizHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            # Keep console output clean and concise
            pass

        def _send_json(self, obj: Any, status: int = HTTPStatus.OK) -> None:
            body = json.dumps(obj, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _send_file(self, path: Path) -> None:
            if not path.exists() or not path.is_file():
                self.send_error(HTTPStatus.NOT_FOUND, "File not found")
                return
            mime, _ = mimetypes.guess_type(str(path))
            body = path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json_body(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)

            if path == "/" or path == "/index.html":
                return self._send_file(ROOT_DIR / "index.html")
            if path.startswith("/static/"):
                rel = Path(path[len("/static/") :]).name
                return self._send_file(STATIC_DIR / rel)
            if path.startswith("/sample_data/"):
                rel_path = (ROOT_DIR / path.lstrip("/")).resolve()
                if str(rel_path).startswith(str((ROOT_DIR / "sample_data").resolve())):
                    return self._send_file(rel_path)
                self.send_error(HTTPStatus.FORBIDDEN)
                return

            if path == "/api/health":
                return self._send_json({"status": "ok", "cases": len(registry.list_metadata())})

            if path == "/api/cases":
                return self._send_json({"cases": registry.list_metadata()})

            parts = [p for p in path.split("/") if p]
            if len(parts) >= 4 and parts[0] == "api" and parts[1] == "case":
                case_id = urllib.parse.unquote(parts[2])
                action = parts[3]
                case = registry.get(case_id)
                if case is None:
                    return self._send_json({"error": f"Unknown case_id: {case_id}"}, HTTPStatus.NOT_FOUND)

                if action == "meta":
                    return self._send_json(case.to_metadata())

                if action == "grid":
                    if not case.has_3d():
                        return self._send_json({"error": "Case has no 3D grid data"}, HTTPStatus.BAD_REQUEST)
                    # Compute global bounding box over active cells for normalized 3D camera framing
                    active_pts = [p for p, a in zip(case.cell_centers, case.actnum) if a] or case.cell_centers
                    xs = [p[0] for p in active_pts]
                    ys = [p[1] for p in active_pts]
                    zs = [p[2] for p in active_pts]
                    is_cpg = bool(case.coord and case.zcorn and len(case.zcorn) == 8 * case.nx * case.ny * case.nz)
                    return self._send_json({
                        "nx": case.nx,
                        "ny": case.ny,
                        "nz": case.nz,
                        "unit_system": case.unit_system,
                        "actnum": case.actnum,
                        "is_corner_point": is_cpg,
                        "coord_len": len(case.coord) if is_cpg and case.coord else 0,
                        "zcorn_len": len(case.zcorn) if is_cpg and case.zcorn else 0,
                        "centers": [[round(c[0], 2), round(c[1], 2), round(c[2], 2)] for c in case.cell_centers],
                        "sizes": [[round(s[0], 2), round(s[1], 2), round(s[2], 2)] for s in case.cell_sizes],
                        "wells": [w.to_dict() for w in case.wells_3d],
                        "bounds": {
                            "xmin": min(xs), "xmax": max(xs),
                            "ymin": min(ys), "ymax": max(ys),
                            "zmin": min(zs), "zmax": max(zs),
                        },
                    })

                if action == "cpg":
                    if not (case.coord and case.zcorn):
                        return self._send_json({"error": "Case has no COORD/ZCORN corner-point data"}, HTTPStatus.NOT_FOUND)
                    hdr = struct.pack("<II", len(case.coord), len(case.zcorn))
                    payload = hdr + struct.pack(f"<{len(case.coord)}f", *case.coord) + struct.pack(f"<{len(case.zcorn)}f", *case.zcorn)
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Length", str(len(payload)))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                if action == "prop":
                    prop_name = qs.get("name", [""])[0].upper()
                    kind = qs.get("kind", ["auto"])[0].lower()
                    step_idx = int(qs.get("step", ["0"])[0])

                    vals: Optional[List[float]] = None
                    time_days: Optional[float] = None
                    global_min: Optional[float] = None
                    global_max: Optional[float] = None

                    if kind in ("static", "auto") and prop_name in case.static_props:
                        vals = case.static_props[prop_name]
                        finite = [v for v in vals if not math.isnan(v)]
                        if finite:
                            global_min, global_max = min(finite), max(finite)
                    elif case.dynamic_steps:
                        clamped = max(0, min(step_idx, len(case.dynamic_steps) - 1))
                        step_obj = case.dynamic_steps[clamped]
                        if prop_name in step_obj["props"]:
                            vals = step_obj["props"][prop_name]
                            time_days = step_obj["time_days"]
                            # Compute global min/max across all steps for stable animation color scale
                            gmin, gmax = math.inf, -math.inf
                            for st in case.dynamic_steps:
                                arr = st["props"].get(prop_name)
                                if arr:
                                    for v in arr:
                                        if not math.isnan(v):
                                            if v < gmin:
                                                gmin = v
                                            if v > gmax:
                                                gmax = v
                            if gmin <= gmax:
                                global_min, global_max = gmin, gmax

                    if vals is None:
                        return self._send_json({"error": f"Property '{prop_name}' not found"}, HTTPStatus.NOT_FOUND)

                    finite = [v for v in vals if not math.isnan(v)]
                    smin = min(finite) if finite else 0.0
                    smax = max(finite) if finite else 1.0
                    smean = (sum(finite) / len(finite)) if finite else 0.0
                    return self._send_json({
                        "name": prop_name,
                        "step": step_idx,
                        "time_days": time_days,
                        "min": round(smin, 5),
                        "max": round(smax, 5),
                        "mean": round(smean, 5),
                        "global_min": round(global_min if global_min is not None else smin, 5),
                        "global_max": round(global_max if global_max is not None else smax, 5),
                        "values": _clean_floats(vals),
                    })

                if action == "summary":
                    req_vecs = qs.get("vectors", [""])[0]
                    if req_vecs:
                        wanted = [v.strip() for v in req_vecs.split(",") if v.strip()]
                        data = {k: _clean_floats(case.summary_vectors[k]) for k in wanted if k in case.summary_vectors}
                    else:
                        data = {k: _clean_floats(v) for k, v in case.summary_vectors.items()}
                    return self._send_json({
                        "case_id": case.case_id,
                        "name": case.name,
                        "unit_system": case.unit_system,
                        "units": case.summary_units,
                        "vectors": data,
                    })

                if action == "logs":
                    return self._send_json({"logs": case.logs})

            self.send_error(HTTPStatus.NOT_FOUND, "Endpoint not found")

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json_body()
                if path in ("/api/load-dir", "/api/load-file"):
                    dir_str = str(body.get("path", "")).strip()
                    if not dir_str:
                        return self._send_json({"error": "File or directory path is required"}, HTTPStatus.BAD_REQUEST)
                    loaded = registry.load_directory(Path(dir_str))
                    if not loaded:
                        return self._send_json(
                            {"error": f"No ECLIPSE/INTERSECT output files found at {dir_str}"},
                            HTTPStatus.NOT_FOUND,
                        )
                    return self._send_json({"loaded": loaded, "cases": registry.list_metadata()})

                if path == "/api/upload":
                    files = body.get("files", [])
                    case_name = str(body.get("case_name", "UploadedCase")).strip() or "UploadedCase"
                    if not files:
                        return self._send_json({"error": "No files uploaded"}, HTTPStatus.BAD_REQUEST)
                    loaded = registry.load_uploaded_files(case_name, files)
                    return self._send_json({"loaded": loaded, "cases": registry.list_metadata()})

                return self._send_json({"error": "Unknown POST endpoint"}, HTTPStatus.NOT_FOUND)
            except Exception as ex:
                return self._send_json({"error": str(ex)}, HTTPStatus.BAD_REQUEST)

        def do_DELETE(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            parts = [p for p in parsed.path.split("/") if p]
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "case":
                cid = urllib.parse.unquote(parts[2])
                ok = registry.remove(cid)
                return self._send_json({"removed": ok, "cases": registry.list_metadata()})
            return self._send_json({"error": "Invalid DELETE path"}, HTTPStatus.NOT_FOUND)

    return ResVizHandler


def create_server(host: str, port: int, registry: CaseRegistry) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), make_handler(registry))
