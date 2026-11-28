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

## Free Open-Source Cloud Hosting Guide ($0/month)

ResViz is a **hybrid Static + Local Python app**:
- In **Static Cloud Mode** (Hugging Face `Static` Spaces or GitHub Pages), `static/ecl_parser.js` parses binary ECLIPSE/INTERSECT files (`.EGRID`, `.GRID`, `.INIT`, `.UNRST`, `.SMSPEC`, `.UNSMRY`, `.SMRY`, `.CSV`, `.DATA`, `.PRT`) **100% locally in the user's browser** — zero backend needed, completely free forever, never sleeps, and user files never leave their computer.
- In **Local Server Mode** (`python app.py`), it uses the Python 3.12 standard library server so you can also load local folder paths directly from disk.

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

### Option A: Hugging Face Spaces — Static SDK (100% Free, Always On)
1. Go to [huggingface.co/new-space](https://huggingface.co/new-space).
2. Choose **Space SDK: Static** -> **Blank**, visibility **Public**.
3. Push this repository (this `README.md` already has `sdk: static` configured, and root `index.html` runs the full 3D/2D app client-side):
   ```bash
   git remote add hf https://huggingface.co/spaces/<your-hf-username>/resviz
   git push --force hf main
   ```
4. Your live public app will be available at `https://<your-hf-username>-resviz.hf.space`.

### Option B: GitHub Pages (100% Free, 2 Clicks)
1. Open your GitHub repository -> **Settings** -> **Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**, select **`main`** and folder **`/ (root)`**, and click **Save**.
3. Your app goes live at `https://<your-username>.github.io/resviz/`.

### Option C: Render.com / Docker (Optional Python Backend)
- Connect your GitHub repo on [render.com](https://render.com) (**New + -> Blueprint** using `render.yaml`) or deploy the included `Dockerfile` anywhere Docker is supported.

## License
MIT License — see [LICENSE](LICENSE).
