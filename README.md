# Image Text Comparator
> Offline desktop tool to compare two screenshots side-by-side using Field Compare, OCR Text Diff, and Pixel Diff

## What is it
Image Text Comparator is a fully offline Electron desktop application that compares two screenshots of structured UI panels and flags every difference. It supports three comparison modes: **Field Compare** (anchors known labels and checks each field's value individually), **OCR Text Diff** (line-by-line text comparison), and **Pixel Diff** (direct pixel-level analysis). No cloud, no API keys — everything runs locally on your machine.

## Why use it
Screenshots of the same UI taken at different resolutions, themes, or times can't be reliably compared with a simple pixel diff — fonts render differently, layouts shift, and checkboxes aren't text. Image Text Comparator solves this by locating each field by its label, extracting its value with targeted OCR, and comparing field-by-field by name. Checkbox states are detected via pixel ink-density analysis, not OCR. The result is a structured diff table showing exactly which settings changed.

## How it was built
The app is built with **Electron 31** and **electron-vite**, with a **React 18 + TypeScript** renderer and **Tailwind CSS** for styling. All image processing and OCR run in the Electron main process; the renderer communicates via a `contextBridge` IPC bridge — keeping Tesseract.js and native image APIs off the renderer thread.

OCR is powered by **Tesseract.js v5**, running fully offline against a bundled `eng.traineddata` language file (~22 MB, downloaded once). Images are preprocessed in the renderer using the Canvas API: upscaled up to 3× (so Tesseract sees text at least 1000 px tall), converted to grayscale, and contrast-stretched at the 1%/99% percentiles to normalise the varied palettes that different UI themes produce.

The **Field Compare** engine (`src/main/fieldCompare.ts`) is the core of the project. It was developed through iterative calibration against real screenshots, with a debug mode that dumps every intermediate crop to disk for inspection. The field schema is a plain JSON file (`src/shared/field-schema.json`), making it straightforward to adapt the tool to any structured UI panel without code changes. Packaging is handled by **electron-builder**, producing a self-contained Windows NSIS installer.

## Comparison Modes

### Field Compare *(default)*
Anchors known field labels in each image independently, then compares values field-by-field — resolution and theme differences don't affect results.
- Runs a full-image OCR pass using Tesseract's sparse-text mode to locate every label
- For each dropdown, crops the region to the right of the label, upscales it, erases horizontal border lines, inverts dark-on-light rows, then OCRs with single-line mode
- For each checkbox, scans a pixel strip left of the label to locate the checkbox border, then measures the dark-pixel ratio of the box interior (60% inset square) to determine checked vs. unchecked state — no OCR involved
- Values are compared with fuzzy matching (exact, or within one edit distance on strings of 6+ characters) to absorb per-image OCR noise from stylised fonts
- Results render as a table: mismatches in red, matches in green, unreadable fields in amber, with clickable rows that highlight the corresponding region on both image previews

### OCR Text Diff
Runs a full-image OCR on each screenshot and diffs the resulting text line by line.
- Uses Tesseract.js on the preprocessed (upscaled + contrast-stretched) image
- Parses TSV output to extract word- and line-level bounding boxes
- Diffs the two line sequences and highlights added, removed, and changed lines
- Best suited for images at the same resolution with similar layouts; does not detect checkbox states

### Pixel Diff
Compares the two images pixel by pixel using the **pixelmatch** library.
- Renders both images onto Canvas elements and extracts raw pixel data
- Applies a configurable sensitivity threshold to ignore minor anti-aliasing and compression artefacts
- Outputs a composite diff image with changed pixels highlighted in red
- Most useful when comparing screenshots of the exact same UI at the same resolution and theme

## Installation

**Prerequisites:** Node.js 18+, npm

```bash
git clone https://github.com/your-username/image-text-comparator.git
cd image-text-comparator
npm install
```

**One-time setup** — download the Tesseract English language data (~22 MB):

```powershell
Invoke-WebRequest -Uri "https://github.com/naptha/tessdata/raw/main/eng.traineddata" `
  -OutFile "resources/tessdata/eng.traineddata"
```

## Usage

```bash
npm run dev        # launch in development mode with hot reload
npm run build      # compile and package → dist/Image Text Comparator Setup 1.0.0.exe
```

Load two screenshots, select a comparison mode, and click **Compare**. The default **Field Compare** mode produces a table of all fields — mismatches highlighted in red, matches in green, unreadable fields in amber.

## Features

**Done**
- ✅ Field Compare mode — label-anchored, field-by-field value diffing via targeted OCR
- ✅ OCR Text Diff mode — full-image OCR with line-by-line diff
- ✅ Pixel Diff mode — direct pixel-level comparison with sensitivity control
- ✅ Checkbox state detection via pixel ink-density (not OCR)
- ✅ Fully offline — Tesseract.js, no API keys or internet required
- ✅ Drag-select region of interest on either image
- ✅ Highlight overlay showing exactly which regions differ
- ✅ Windows installer (`.exe`) via electron-builder

**Planned**
- ⬜ Custom field schemas — define your own label set for any structured UI panel
- ⬜ Export diff report to PDF/CSV

## Contributing
Issues and PRs are welcome. Please open an issue before submitting large changes.

## License
[MIT](https://opensource.org/licenses/MIT)
