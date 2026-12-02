"""End-to-end tests for ResViz ECLIPSE/INTERSECT parser, CaseRegistry, and HTTP API handler."""

from __future__ import annotations

import base64
import io
import json
import unittest
from pathlib import Path

from resviz.server import CaseRegistry, make_handler

SPE1_OUT = Path(r"E:\REA_project\eclipse_simulator\output\SPE1")
DEMO_OUT = Path(r"E:\REA_project\eclipse_simulator\output\DEMO_WATERFLOOD")


class _InMemoryHTTPClient:
    """Invoke ResViz BaseHTTPRequestHandler routes directly in-memory without OS sockets."""

    def __init__(self, registry: CaseRegistry) -> None:
        self.handler_cls = make_handler(registry)

    def request(self, path: str, method: str = "GET", body: dict | None = None):
        raw_body = json.dumps(body).encode("utf-8") if body is not None else b""
        req_lines = [
            f"{method} {path} HTTP/1.1\r\n",
            "Host: 127.0.0.1\r\n",
            f"Content-Length: {len(raw_body)}\r\n",
        ]
        if body is not None:
            req_lines.append("Content-Type: application/json\r\n")
        req_lines.append("\r\n")
        raw_req = "".join(req_lines).encode("ascii") + raw_body

        rfile = io.BytesIO(raw_req)
        wfile = io.BytesIO()

        class _FakeSocket:
            def makefile(self, mode: str, *_args, **_kwargs):
                return rfile if "r" in mode else wfile

            def sendall(self, data: bytes) -> None:
                wfile.write(data)

        self.handler_cls(_FakeSocket(), ("127.0.0.1", 0), None)  # type: ignore[arg-type]

        raw_resp = wfile.getvalue()
        head, _, payload = raw_resp.partition(b"\r\n\r\n")
        head_lines = head.decode("iso-8859-1").split("\r\n")
        status = int(head_lines[0].split(" ")[1])
        headers = {}
        for ln in head_lines[1:]:
            if ":" in ln:
                k, v = ln.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        if "application/json" in headers.get("content-type", ""):
            return status, json.loads(payload.decode("utf-8"))
        return status, payload.decode("utf-8", errors="replace")


class TestResVizEndToEnd(unittest.TestCase):
    def setUp(self) -> None:
        self.registry = CaseRegistry()
        self.client = _InMemoryHTTPClient(self.registry)

    def tearDown(self) -> None:
        self.registry.cleanup()

    def test_01_static_dashboard_and_health(self) -> None:
        st, html = self.client.request("/")
        self.assertEqual(st, 200)
        self.assertIn("ResViz", html)
        self.assertIn("viewer3d.js", html)
        self.assertIn("charts2d.js", html)

        st2, js3d = self.client.request("/static/viewer3d.js")
        self.assertEqual(st2, 200)
        self.assertIn("ReservoirViewer3D", js3d)

        st_ecl, jsecl = self.client.request("/static/ecl_parser.js")
        self.assertEqual(st_ecl, 200)
        self.assertIn("ClientEclParser", jsecl)

        st_sd, _ = self.client.request("/sample_data/DEMO/DEMO.EGRID")
        self.assertEqual(st_sd, 200)

        st3, health = self.client.request("/api/health")
        self.assertEqual(st3, 200)
        self.assertEqual(health["status"], "ok")

    @unittest.skipUnless(SPE1_OUT.exists(), "SPE1 outputs not generated yet")
    def test_02_load_dir_spe1_and_inspect_3d_2d_logs(self) -> None:
        st, res = self.client.request("/api/load-dir", method="POST", body={"path": str(SPE1_OUT)})
        self.assertEqual(st, 200)
        names = {c["name"] for c in res["loaded"]}
        self.assertIn("SPE1CASE1", names)
        self.assertIn("SPE1CASE2", names)

        c1 = next(c for c in res["loaded"] if c["name"] == "SPE1CASE1")
        cid = c1["case_id"]
        self.assertTrue(c1["has_3d"])
        self.assertTrue(c1["has_2d"])
        self.assertEqual(c1["grid"]["nx"], 10)
        self.assertEqual(c1["grid"]["ny"], 10)
        self.assertEqual(c1["grid"]["nz"], 3)
        self.assertEqual(len(c1["timesteps"]), 41)
        self.assertIn("PERMX", c1["static_properties"])
        self.assertIn("PORO", c1["static_properties"])
        self.assertIn("PRESSURE", c1["dynamic_properties"])
        self.assertIn("SGAS", c1["dynamic_properties"])
        self.assertIn("RS", c1["dynamic_properties"])

        # 3D Grid API (including 3D well trajectories, completions, and binary CPG endpoint)
        st_g, grid = self.client.request(f"/api/case/{cid}/grid")
        self.assertEqual(st_g, 200)
        self.assertTrue(grid["is_corner_point"])
        self.assertEqual(len(grid["centers"]), 300)
        self.assertEqual(len(grid["sizes"]), 300)
        st_cpg, _cpg_raw = self.client.request(f"/api/case/{cid}/cpg")
        self.assertEqual(st_cpg, 200)
        self.assertEqual(len(grid["wells"]), 2)
        wmap = {w["name"]: w for w in grid["wells"]}
        self.assertEqual(wmap["INJ"]["well_type"], "INJE")
        self.assertEqual(wmap["INJ"]["fluid"], "GAS")
        self.assertEqual((wmap["INJ"]["head_i"], wmap["INJ"]["head_j"]), (0, 0))
        self.assertEqual(wmap["PROD"]["well_type"], "PROD")
        self.assertEqual((wmap["PROD"]["head_i"], wmap["PROD"]["head_j"]), (9, 9))
        self.assertEqual(wmap["PROD"]["completions"][0]["k"], 2)

        # Static property (PERMX)
        st_p1, permx = self.client.request(f"/api/case/{cid}/prop?name=PERMX&kind=static")
        self.assertEqual(st_p1, 200)
        self.assertEqual(len(permx["values"]), 300)
        self.assertAlmostEqual(permx["min"], 50.0, places=2)
        self.assertAlmostEqual(permx["max"], 500.0, places=2)

        # Dynamic property (SGAS at final step 40)
        st_p2, sgas = self.client.request(f"/api/case/{cid}/prop?name=SGAS&kind=dynamic&step=40")
        self.assertEqual(st_p2, 200)
        self.assertEqual(len(sgas["values"]), 300)
        self.assertGreater(sgas["max"], 0.3)

        # 2D Summary API
        st_s, smry = self.client.request(f"/api/case/{cid}/summary")
        self.assertEqual(st_s, 200)
        self.assertIn("WBHP:INJ", smry["vectors"])
        self.assertIn("WBHP:PROD", smry["vectors"])
        self.assertIn("WOPR:PROD", smry["vectors"])
        self.assertIn("WGOR:PROD", smry["vectors"])
        self.assertEqual(len(smry["vectors"]["TIME"]), 41)

        # Logs API
        st_l, logs = self.client.request(f"/api/case/{cid}/logs")
        self.assertEqual(st_l, 200)
        self.assertIn("SPE1CASE1.PRT", logs["logs"])

    def test_03_load_bundled_sample_data_with_binary_zwel_iwel_icon_wells(self) -> None:
        sample_dir = Path(__file__).resolve().parent.parent / "sample_data"
        self.assertTrue(sample_dir.exists())
        st, res = self.client.request("/api/load-dir", method="POST", body={"path": str(sample_dir)})
        self.assertEqual(st, 200)
        demo = next(c for c in res["loaded"] if c["name"] == "DEMO")
        self.assertTrue(demo["has_3d"])
        self.assertTrue(demo["has_2d"])
        self.assertIn("SWAT", demo["dynamic_properties"])
        self.assertEqual(len(demo["wells_3d"]), 2)
        wmap = {w["name"]: w for w in demo["wells_3d"]}
        self.assertEqual(wmap["INJ1"]["well_type"], "INJE")
        self.assertEqual(wmap["INJ1"]["fluid"], "WATER")
        self.assertEqual(len(wmap["INJ1"]["completions"]), 3)
        self.assertEqual(wmap["PROD1"]["well_type"], "PROD")
        self.assertEqual(len(wmap["PROD1"]["completions"]), 3)

    def test_04_browser_upload_intersect_csv_and_delete(self) -> None:
        csv_text = (
            "TIME,FPR,FOPR,WBHP:INJ1,WBHP:PROD1\n"
            "DAYS,PSIA,STB/DAY,PSIA,PSIA\n"
            "0,4800,0,4800,4800\n"
            "365,4500,18500,6200,2900\n"
            "730,4200,16200,5900,2100\n"
        )
        b64 = base64.b64encode(csv_text.encode("utf-8")).decode("ascii")
        st, res = self.client.request(
            "/api/upload",
            method="POST",
            body={"case_name": "INTERSECT_CSV_DEMO", "files": [{"name": "IX_RUN.CSV", "content_b64": b64}]},
        )
        self.assertEqual(st, 200)
        self.assertEqual(len(res["loaded"]), 1)
        cid = res["loaded"][0]["case_id"]
        self.assertTrue(res["loaded"][0]["has_2d"])

        st_s, smry = self.client.request(f"/api/case/{cid}/summary")
        self.assertEqual(st_s, 200)
        self.assertEqual(smry["vectors"]["FOPR"], [0.0, 18500.0, 16200.0])

        # Delete uploaded case cleanly
        st_d, dres = self.client.request(f"/api/case/{cid}", method="DELETE")
        self.assertEqual(st_d, 200)
        self.assertTrue(dres["removed"])

    def test_05_smart_single_file_auto_discovery(self) -> None:
        sample_dir = Path(__file__).resolve().parent.parent / "sample_data"

        # 1. Start from ONLY SPE1CASE1.DATA -> auto-loads EGRID, INIT, UNRST, SMSPEC, UNSMRY, INCLUDEs
        spe1_data = sample_dir / "SPE1CASE1" / "SPE1CASE1.DATA"
        st, res = self.client.request("/api/load-file", method="POST", body={"path": str(spe1_data)})
        self.assertEqual(st, 200)
        self.assertEqual(len(res["loaded"]), 1)
        m = res["loaded"][0]
        self.assertTrue(m["has_3d"])
        self.assertTrue(m["has_2d"])
        self.assertEqual(len(m["wells_3d"]), 2)
        self.assertEqual(len(m["timesteps"]), 41)

        # 2. Start from ONLY SPE1CASE1.UNSMRY -> still discovers full 3D + 2D case!
        spe1_unsmry = sample_dir / "SPE1CASE1" / "SPE1CASE1.UNSMRY"
        st2, res2 = self.client.request("/api/load-file", method="POST", body={"path": str(spe1_unsmry)})
        self.assertEqual(st2, 200)
        self.assertTrue(res2["loaded"][0]["has_3d"])
        self.assertTrue(res2["loaded"][0]["has_2d"])

        # 3. Start from mixed-case ALWYN_Case16.DATA -> case-insensitively matches ALWYN_CASE16.EGRID/.UNRST/.UNSMRY
        alwyn_data = sample_dir / "ALWYN_Case16_E100.DATA" / "ALWYN_Case16.DATA"
        if alwyn_data.exists():
            st3, res3 = self.client.request("/api/load-file", method="POST", body={"path": str(alwyn_data)})
            self.assertEqual(st3, 200)
            al = res3["loaded"][0]
            self.assertTrue(al["has_3d"])
            self.assertTrue(al["has_2d"])
            self.assertEqual(len(al["wells_3d"]), 10)
            self.assertEqual(len(al["timesteps"]), 18)


if __name__ == "__main__":
    unittest.main()
