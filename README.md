---
title: ResViz
emoji: 🛢️
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
license: mit
short_description: Interactive 3D & 2D ECLIPSE / INTERSECT Reservoir Visualizer
---

# ResViz — Open-Source 3D & 2D Reservoir Simulation Visualizer

A zero-dependency, interactive web dashboard for visualizing **ECLIPSE** and **INTERSECT** reservoir simulation outputs—featuring **3D reservoir models with wellbores & perforations** and a **2D multi-case simulation curves studio**.

## Supported Input Formats (ECLIPSE & INTERSECT)
- **3D Grid, Properties & Wells:** `.EGRID`, `.GRID`, `.INIT` (`PORO`, `PORV`, `PERMX`, `PERMY`, `PERMZ`, `DX`, `DY`, `DZ`, `DEPTH`), `.UNRST`, `.RST`, `.X0001..` (`PRESSURE`, `SWAT`, `SOIL`, `SGAS`, `RS`, plus `ZWEL`/`IWEL`/`ICON` well trajectories), and `.DATA`/`.INC` (`WELSPECS`/`COMPDAT`)
- **2D Summary Curves:** `.SMSPEC` + `.UNSMRY` (binary), `.SMRY`, `.RSM`, `.CSV`
- **Run Logs:** `.PRT`, `.MSG`

## Features
- **Interactive 3D Reservoir & Well Viewer:**
  - Orbit/Rotate, Pan, Zoom, Z-Exaggeration, Exploded Layer Separation, I/J/K Slice Filters, Value Cutoff, 6 Scientific Colormaps, Click-to-Inspect Cell, and 2D I-J Layer Map mode
  - **3D Well Visualization:** Color-coded Injector (`▲ GAS/WATER INJ`) & Producer (`● PROD`) wellbores rising above the reservoir with perforation interval markers and floating labels, toggleable via the `Wells` checkbox
  - Animated Play/Pause timestep scrubber
- **Interactive 2D Curves Studio:**
  - Multi-case comparison overlays (solid/dashed/dotted curves across loaded cases)
  - Presets (`Overview 4-Panel`, `Pressures`, `Rates`, `Ratios`, `Cumulatives`, `Custom Selection`), `Years/Days` toggle, `Log Y`, synchronized crosshair tooltip, and `CSV` / `SVG` export
- **Dynamic Import:** Load any local simulation folder or drag-and-drop simulation files directly in the browser.

## Run Locally

```powershell
cd E:\REA_project\resviz
python app.py --port 8501 --open-browser
```

Open `http://127.0.0.1:8501/`.

---

## Free Open-Source Cloud Hosting Guide (\$0/month)

Because ResViz uses **only the Python 3.12 standard library** and ships with bundled `sample_data/`, a `Dockerfile`, and `render.yaml`, you can publish it on GitHub and host it live for free in minutes:

### Step 1: Publish to GitHub (Open Source under MIT)
```bash
cd resviz
git init
git add .
git commit -m "Initial open-source release of ResViz"
git branch -M main
git remote add origin https://github.com/<your-username>/resviz.git
git push -u origin main
```

### Option A: Hugging Face Spaces (Recommended — Free 16 GB RAM, 2 vCPU, Docker)
1. Go to [huggingface.co/new-space](https://huggingface.co/new-space).
2. Choose **Space SDK: Docker** -> **Blank**, visibility **Public**.
3. Push this repository (the included `Dockerfile` exposes port `7860` automatically).
4. Your live public app will be available at `https://<your-username>-resviz.hf.space`.

### Option B: Render.com (1-Click Blueprint via `render.yaml`)
1. Go to [render.com](https://render.com) -> **New +** -> **Blueprint**.
2. Connect your GitHub `resviz` repository.
3. Render automatically reads `render.yaml` (`plan: free`, `startCommand: python app.py`) and binds `$PORT`.
4. Your app goes live at `https://resviz.onrender.com`.

### Option C: Koyeb / Railway / Fly.io
- Any platform that runs a `Dockerfile` will build and start ResViz in < 10 seconds with zero pip installs.

## License
MIT License — see [LICENSE](LICENSE).
