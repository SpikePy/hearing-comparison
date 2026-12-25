# Hearing Comparison — Multi-Person Audiometry & Boxplot Analysis

A local, purely client-side web application (zero external dependencies, no build step) to measure, statistically analyze, and visually compare the hearing thresholds of multiple people across the human hearing spectrum.

## Features

- **Multi-Person Comparison (configurable):** Add and compare 1 to 10 participants with custom names and color coding.
- **Interactive Frequency Band Editor:** Configure frequency count (2–20), lower and upper cutoff frequencies (20 Hz – 20 kHz), and trials per frequency directly on a full-width logarithmic hearing curve — drag cutoff handles, drag points, click to add, double-click to remove, or type exact Hz values below the diagram.
- **Multiple Trials per Frequency:** Defaults to **5 measurements per frequency** (configurable 1–15), in either shuffled or ascending order.
- **Ear Mode (Both Ears or Separate L/R):** Measure **both ears simultaneously (Stereo)** or **left and right ears separately** via the Web Audio `StereoPannerNode` (with `ChannelMergerNode` fallback) plus a built-in **Left / Right headphone check**.
- **OS / DAC Baseline Volume Calibration:** Built-in continuous reference tone with live level slider (`-85` to `-3 dBFS`), logarithmic frequency slider (`20 Hz` – `20 kHz`), and 3 quick-check presets (`-75 dB`, `-40 dB`, `-3 dB`) to lock in a sensible system/DAC baseline volume before testing.
- **Orientation Tone & Live Output Meter (Web Audio API):** Before the first trial of each frequency, plays a 1-second full-volume orientation tone (`-0.5 dBFS`, toggleable) followed by a ≥1 s pause so you know exactly which pitch to listen for. Each trial then ramps smoothly from `-85 dBFS` to `-3 dBFS` at your chosen speed (`1` – `20 dB/s`) with a live dBFS slider readout. Press **Spacebar** or click as soon as you hear the tone, or press **`S`** to skip a frequency.
- **Boxplots & Connected Mean Curves:**
  - **Per Person:** Boxplot at every measured frequency (min/max whiskers, Q1–Q3 box, median, individual trial dots, outliers) with **connected means** forming a clear frequency response curve. In separate ear mode, displays paired **Left (Blue, solid)** and **Right (Red, dashed)** boxplots.
  - **Direct Comparison:** Overlaid mean frequency curves of all participants with optional Q1–Q3 spread bands, ear filter (`Left & Right` / `Left Only` / `Right Only`), audiogram Y-axis toggle, and interactive hover tooltips.
- **Local Persistence, Presets & Export:** Automatically saves measurements, settings, custom frequencies, and chart view preferences in `localStorage`; supports named **Presets**, **JSON** import/export, **CSV** table export, **SVG** chart downloads, and built-in **Demo Data**.

## Usage

### Online (GitHub Pages)
Use the app directly in your browser via GitHub Pages:
**[https://spikepy.github.io/hearing-comparison/](https://spikepy.github.io/hearing-comparison/)**

### Run Locally
Because the app has zero dependencies and requires no build step, you can run it in either of two ways:

1. **Open directly:** Double-click `index.html` to open it in your browser.
2. **Local web server (optional):**
   ```bash
   python3 -m http.server 8080
   ```
   Then open `http://localhost:8080` in your browser.

## Measurement Workflow

1. **Calibrate:** Put on headphones in a quiet room, open **Calibrate Baseline Volume (OS/DAC)**, check Left/Right orientation, and set your OS/DAC volume once (do not change it between participants).
2. **Configure:** Set participants, adjust the frequency band, cutoff range, trials per frequency, ramp speed, and ear mode.
3. **Measure:** Start the test for each participant. Click **“I Hear the Tone!”** or press **Spacebar** as soon as the rising tone becomes audible (or press **`S`** to skip an inaudible frequency).
4. **Analyze:** Inspect the KPI summary cards, combined mean comparison chart, per-person boxplots with connected means, and the full data table.

## Project Structure

- `index.html` — Application layout (Configuration, Test, Results)
- `styles.css` — Dark audio-lab UI styling and responsive layouts
- `audio.js` — Web Audio API sine generator with stereo L/R panning, dB-linear ramps, click-free envelopes, preview tone, and continuous calibration
- `charts.js` — Descriptive statistics (mean, median, quartiles, whiskers, outliers) and pure SVG renderer for boxplots and comparison charts
- `app.js` — Application controller, interactive SVG frequency band editor, test runner, LocalStorage persistence, presets, demo data, and JSON/CSV export

## Disclaimer

Measurements are recorded in **dBFS** (relative digital full-scale level). Because consumer headphones and OS/DAC gains are not audiometrically calibrated to dB HL, results are intended for **relative comparison between participants on the same audio setup** — this tool is not a medical diagnostic device.
