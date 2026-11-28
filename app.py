"""
ResViz — Interactive 3D & 2D Reservoir Simulation Visualizer (ECLIPSE / INTERSECT).

Local usage:
  python app.py --port 8501 --open-browser

Cloud usage (Render, Hugging Face Spaces, Fly.io, Koyeb, Railway):
  Automatically binds 0.0.0.0:$PORT when the PORT environment variable is set.
"""

from __future__ import annotations

import argparse
import os
import webbrowser
from pathlib import Path

from resviz.server import CaseRegistry, create_server

APP_ROOT = Path(__file__).resolve().parent
DEFAULT_PRELOAD_CANDIDATES = [
    APP_ROOT.parent / "eclipse_simulator" / "output" / "SPE1",
    APP_ROOT.parent / "eclipse_simulator" / "output" / "DEMO_WATERFLOOD",
    APP_ROOT / "sample_data",
]


def main() -> int:
    env_port = os.environ.get("PORT")
    default_host = "0.0.0.0" if env_port else "127.0.0.1"
    default_port = int(env_port) if env_port else 8501

    parser = argparse.ArgumentParser(
        description="ResViz — Interactive 3D & 2D Reservoir Simulation Visualizer (ECLIPSE & INTERSECT)"
    )
    parser.add_argument("--host", default=default_host, help="Bind host (default: 127.0.0.1 locally, 0.0.0.0 in cloud)")
    parser.add_argument("--port", type=int, default=default_port, help="Bind port (default: $PORT or 8501)")
    parser.add_argument(
        "--preload",
        nargs="*",
        type=Path,
        default=None,
        help="Optional directories containing ECLIPSE/INTERSECT outputs to preload on startup",
    )
    parser.add_argument("--open-browser", action="store_true", help="Open the dashboard in the default browser")
    args = parser.parse_args()

    registry = CaseRegistry()
    if args.preload is not None:
        preload_dirs = args.preload
    else:
        # Prefer local simulator outputs if available; fall back to bundled sample_data for cloud hosting
        local_hits = [p for p in DEFAULT_PRELOAD_CANDIDATES[:2] if p.exists()]
        preload_dirs = local_hits if local_hits else [p for p in DEFAULT_PRELOAD_CANDIDATES[2:] if p.exists()]

    for d in preload_dirs:
        try:
            loaded = registry.load_directory(d)
            for m in loaded:
                print(
                    f"[Preloaded] {m['name']} ({m['grid']['nx']}x{m['grid']['ny']}x{m['grid']['nz']}, "
                    f"wells={len(m['wells_3d'])}, steps={len(m['timesteps'])}, summary={m['summary_count']})"
                )
        except Exception as ex:
            print(f"[Warn] Could not preload {d}: {ex}")

    server = create_server(args.host, args.port, registry)
    display_host = "127.0.0.1" if args.host == "0.0.0.0" else args.host
    url = f"http://{display_host}:{args.port}/"
    print(f"\nResViz Interactive Dashboard running at: {url} (bound to {args.host}:{args.port})")
    print("Press Ctrl+C to stop.\n")

    if args.open_browser:
        webbrowser.open(url)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down ResViz...")
    finally:
        server.server_close()
        registry.cleanup()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
