---
title: ResViz
emoji: 🛢️
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
license: mit
short_description: Interactive 3D & 2D ECLIPSE / INTERSECT Reservoir Visualizer
---

# ResViz — Open-Source 3D & 2D Reservoir Simulation Visualizer

**Live Online App:** [https://huggingface.co/spaces/Aymenmed96/resviz](https://huggingface.co/spaces/Aymenmed96/resviz)

A zero-dependency, interactive web dashboard for visualizing **ECLIPSE** and **INTERSECT** reservoir simulation outputs—featuring a **WebGL 3D Corner-Point Grid & well viewer** and a **2D multi-case simulation curves studio**.

## Supported Input Formats (ECLIPSE & INTERSECT)
- **3D Grid, Properties & Wells:** `.EGRID`, `.GRID` (full Corner-Point `COORD` + `ZCORN` with faults), `.INIT`, `.GRDECL` (`PORO`, `PORV`, `PERMX`, `PERMY`, `PERMZ`, `NTG`, `SATNUM`, `DX`, `DY`, `DZ`, `DEPTH`), `.UNRST`, `.RST`, `.X0001..` (`PRESSURE`, `SWAT`, `SOIL`, `SGAS`, `RS`, plus `ZWEL`/`IWEL`/`ICON` well trajectories), and `.DATA`/`.INC`/`.SCH`/`.WEL` (`WELSPECS`/`COMPDAT`)
- **2D Summary Curves:** `.SMSPEC` + `.UNSMRY` (binary), `.SMRY`, `.RSM`, `.CSV`
- **Run Logs:** `.PRT`, `.MSG`

## Features
- **Interactive 3D Reservoir & Well Viewer (WebGL):**
  - Hardware-accelerated 1:1 Corner-Point Grid rendering with automatic fault-throw face detection, two-sided directional lighting, and 24-bit GPU click-to-inspect cell picking
  - Orbit/Rotate, Pan, Zoom, Z-Exaggeration, Exploded Layer Separation, I/J/K Slice Filters, Value Cutoff, 6 Scientific Colormaps, and true Corner-Point 2D Layer Map mode
  - **3D Well Visualization:** Color-coded Injector (`▲ GAS/WATER INJ`) & Producer (`● PROD`) wellbores rising above the reservoir with perforation interval markers and floating labels, toggleable via the `Wells` checkbox
  - Animated Play/Pause timestep scrubber
- **Interactive 2D Curves Studio:**
  - Multi-case comparison overlays (solid/dashed/dotted curves across loaded cases)
  - Presets (`Overview 4-Panel`, `Pressures`, `Rates`, `Ratios`, `Cumulatives`, `Custom Selection`), `Years/Days` toggle, `Log Y`, synchronized crosshair tooltip, and `CSV` / `SVG` export
- **Dynamic Import:** Load any local simulation folder or drag-and-drop simulation files directly in the browser (parsed 100% locally in browser memory when used online).

## Run Locally (Windows / macOS / Linux)

> **Important:** The bundled `sample_data/` binaries are stored with **Git LFS**. Make sure [Git LFS](https://git-lfs.com/) is installed before cloning (downloading the GitHub ZIP will only include small LFS pointer stubs instead of the binary files).

```bash
# 1. Install Git LFS once (macOS: brew install git-lfs | Windows: included with Git for Windows)
git lfs install

# 2. Clone the repository (downloads full sample_data binaries automatically)
git clone https://github.com/Aymenmed96/resviz.git
cd resviz

# 3. Start ResViz (use python3 on macOS/Linux, python on Windows)
python3 app.py --port 8501 --open-browser
```

Open `http://127.0.0.1:8501/`.
*(If you already cloned without Git LFS, run `git lfs install && git lfs pull` inside the `resviz` folder.)*

## License
MIT License — see [LICENSE](LICENSE).
