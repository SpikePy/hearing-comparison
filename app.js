/**
 * Main application controller for Hearing Comparison (Multi-Person Audiometry).
 * Supports measuring both ears simultaneously ("both") or left/right ear separately ("separate").
 */
(function () {
  "use strict";

  const STORAGE_KEY = "hoervergleich_state_v1";
  const PREFS_STORAGE_KEY = "hoervergleich_prefs_v1";
  const PRESETS_STORAGE_KEY = "hoervergleich_presets_v1";
  const PALETTE = [
    "#4f8cff", // Blue
    "#22c55e", // Green
    "#f59e0b", // Amber
    "#ec4899", // Pink
    "#a855f7", // Purple
    "#06b6d4", // Cyan
    "#ef4444", // Red
    "#84cc16", // Lime
    "#f97316", // Orange
    "#14b8a6"  // Teal
  ];

  // Standard audiometric colors for Left vs. Right inside a person's individual boxplot
  const EAR_COLORS = {
    left: "#38bdf8",  // Cyan-Blue = Left ear
    right: "#f43f5e"  // Rose-Red = Right ear
  };

  const EAR_LABELS = {
    both: "Both Ears",
    left: "Left Ear (L)",
    right: "Right Ear (R)"
  };

  const EAR_SHORT = {
    both: "Both",
    left: "Left",
    right: "Right"
  };

  const audio = new window.HearingAudio.HearingAudioEngine();
  const { computeStats, formatFreq, formatDb, renderUnifiedChart, downloadSvg } =
    window.HearingCharts;

  // ==================== STATE & MIGRATION ====================
  function getDefaultViewPrefs() {
    return {
      audiogramAxis: true,
      showBoxplots: true,
      showMeans: true,
      showPoints: true,
      comparisonBands: false,
      showLrDiff: false,
      resultsEarFilter: "all",
      version: 2
    };
  }

  function loadStoredPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function saveStoredPrefs(config, viewPrefs, frequencies) {
    try {
      localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({
          config,
          viewPrefs,
          frequencies: Array.isArray(frequencies) ? frequencies : undefined,
          updatedAt: new Date().toISOString()
        })
      );
      flashSavedIndicator();
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function loadPresets() {
    try {
      const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function savePresets(list) {
    try {
      localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function createDefaultState() {
    const stored = loadStoredPrefs();
    const baseConfig = {
      personCount: 2,
      freqCount: 8,
      trialsPerFreq: 5,
      minFreq: 100,
      maxFreq: 16000,
      rampSpeed: 6,
      earMode: "both", // "both" | "separate"
      orderMode: "shuffled",
      previewTone: true
    };
    const config = stored && stored.config ? Object.assign({}, baseConfig, stored.config) : baseConfig;
    const frequencies =
      stored && Array.isArray(stored.frequencies) && stored.frequencies.length >= 2
        ? [...stored.frequencies]
        : generateFrequencies(config.minFreq, config.maxFreq, config.freqCount);
    config.freqCount = frequencies.length;
    const persons = [];
    for (let i = 0; i < config.personCount; i++) {
      persons.push(createPerson(i, `Person ${i + 1}`));
    }
    return {
      config,
      frequencies,
      persons,
      activePersonIndex: 0
    };
  }

  function createPerson(index, name) {
    return {
      id: "p_" + Date.now() + "_" + index + "_" + Math.random().toString(36).slice(2, 6),
      name: name || `Person ${index + 1}`,
      color: PALETTE[index % PALETTE.length],
      measurements: {
        both: {},
        left: {},
        right: {}
      },
      skipped: {
        both: {},
        left: {},
        right: {}
      }
    };
  }

  /**
   * Ensure `person.measurements` and `person.skipped` have the `{ both, left, right }` shape.
   * Seamlessly migrates legacy v1 `{ "100": [...] }` objects into `both`.
   */
  function normalizePersonMeasurements(person) {
    if (!person.measurements || typeof person.measurements !== "object") {
      person.measurements = { both: {}, left: {}, right: {} };
    } else {
      const m = person.measurements;
      if (!m.both && !m.left && !m.right) {
        person.measurements = { both: { ...m }, left: {}, right: {} };
      } else {
        if (!m.both) m.both = {};
        if (!m.left) m.left = {};
        if (!m.right) m.right = {};
      }
    }

    if (!person.skipped || typeof person.skipped !== "object") {
      person.skipped = { both: {}, left: {}, right: {} };
    } else {
      if (!person.skipped.both) person.skipped.both = {};
      if (!person.skipped.left) person.skipped.left = {};
      if (!person.skipped.right) person.skipped.right = {};
    }
  }

  function isFreqSkipped(person, freq, channel) {
    normalizePersonMeasurements(person);
    const ch = channel || "both";
    return Boolean(person.skipped[ch] && person.skipped[ch][String(freq)]);
  }

  function markFreqSkipped(person, freq, channel) {
    normalizePersonMeasurements(person);
    const ch = channel || "both";
    person.skipped[ch][String(freq)] = true;
  }

  function getActiveChannels() {
    return state.config.earMode === "separate" ? ["left", "right"] : ["both"];
  }

  function getTrials(person, freq, channel) {
    normalizePersonMeasurements(person);
    const ch = channel || "both";
    const bucket = person.measurements[ch];
    return (bucket && bucket[String(freq)]) || [];
  }

  function addTrial(person, freq, channel, entry) {
    normalizePersonMeasurements(person);
    const ch = channel || "both";
    const freqKey = String(freq);
    if (!Array.isArray(person.measurements[ch][freqKey])) {
      person.measurements[ch][freqKey] = [];
    }
    person.measurements[ch][freqKey].push(entry);
  }

  function roundFrequency(raw) {
    const clamped = Math.max(20, Math.min(20000, raw));
    if (clamped < 100) return Math.round(clamped / 5) * 5;
    if (clamped < 1000) return Math.round(clamped / 10) * 10;
    if (clamped < 5000) return Math.round(clamped / 50) * 50;
    return Math.round(clamped / 100) * 100;
  }

  function generateFrequencies(minHz, maxHz, count) {
    const min = Math.max(20, Math.min(20000, Number(minHz) || 100));
    const max = Math.max(min + 20, Math.min(20000, Number(maxHz) || 16000));
    const n = Math.max(2, Math.min(20, Math.round(Number(count) || 8)));

    const logMin = Math.log10(min);
    const logMax = Math.log10(max);
    const freqs = [];

    for (let i = 0; i < n; i++) {
      const ratio = n === 1 ? 0 : i / (n - 1);
      const raw = Math.pow(10, logMin + ratio * (logMax - logMin));
      freqs.push(roundFrequency(raw));
    }

    return Array.from(new Set(freqs)).sort((a, b) => a - b);
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.config || !Array.isArray(parsed.persons) || !Array.isArray(parsed.frequencies)) {
        return createDefaultState();
      }
      if (parsed.config.earMode !== "separate") {
        parsed.config.earMode = "both";
      }
      if (typeof parsed.config.previewTone !== "boolean") {
        parsed.config.previewTone = true;
      }
      parsed.persons.forEach(normalizePersonMeasurements);
      return parsed;
    } catch (_) {
      return createDefaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  let state = loadState();
  const storedPrefsObj = loadStoredPrefs();
  let viewPrefs = Object.assign(getDefaultViewPrefs(), (storedPrefsObj && storedPrefsObj.viewPrefs) || {});
  // One-time migration to make the intuitive audiogram Y-axis (quieter at top) the default
  if (!storedPrefsObj || !storedPrefsObj.viewPrefs || storedPrefsObj.viewPrefs.version !== 2) {
    viewPrefs.audiogramAxis = true;
    viewPrefs.version = 2;
  }
  let presets = loadPresets();
  let savedIndicatorTimer = null;

  // Runtime test runner state (not persisted)
  const runner = {
    phase: "idle", // "idle" | "waiting" | "playing" | "paused" | "done"
    queue: [],     // array of { freq, channel } remaining for active person
    currentItem: null,
    delayTimer: null
  };

  // ==================== DOM ELEMENTS ====================
  const views = {
    setup: document.getElementById("view-setup"),
    test: document.getElementById("view-test"),
    results: document.getElementById("view-results")
  };
  const navBtns = {
    setup: document.getElementById("nav-setup"),
    test: document.getElementById("nav-test"),
    results: document.getElementById("nav-results")
  };

  const els = {
    // Setup
    personCount: document.getElementById("input-person-count"),
    personList: document.getElementById("person-list"),
    rampSpeed: document.getElementById("input-ramp-speed"),
    rampSpeedReadout: document.getElementById("ramp-speed-readout"),
    earModeRadios: Array.from(document.querySelectorAll('input[name="ear-mode"]')),
    orderMode: document.getElementById("input-order-mode"),
    previewTone: document.getElementById("input-preview-tone"),
    previewFreqTotal: document.getElementById("preview-freq-total"),
    previewTrialsCount: document.getElementById("preview-trials-count"),
    btnFreqDec: document.getElementById("btn-freq-dec"),
    btnFreqInc: document.getElementById("btn-freq-inc"),
    btnTrialsDec: document.getElementById("btn-trials-dec"),
    btnTrialsInc: document.getElementById("btn-trials-inc"),
    trialsDotPicker: document.getElementById("trials-dot-picker"),
    previewDurationEst: document.getElementById("preview-duration-est"),
    freqChips: document.getElementById("freq-chips"),
    inputAddFreq: document.getElementById("input-add-freq"),
    btnAddFreq: document.getElementById("btn-add-freq"),
    freqBandContainer: document.getElementById("freq-band-container"),
    btnDistributeFreqs: document.getElementById("btn-distribute-freqs"),
    btnResetParams: document.getElementById("btn-reset-params"),
    prefsSavedIndicator: document.getElementById("prefs-saved-indicator"),
    selectPreset: document.getElementById("select-preset"),
    btnSavePreset: document.getElementById("btn-save-preset"),
    btnDeletePreset: document.getElementById("btn-delete-preset"),
    btnToggleCalPanel: document.getElementById("btn-toggle-calibration-panel"),
    btnCloseCalPanel: document.getElementById("btn-close-calibration-panel"),
    calibrationPanel: document.getElementById("calibration-panel"),
    inputCalDb: document.getElementById("input-cal-db"),
    calDbReadout: document.getElementById("cal-db-readout"),
    inputCalFreq: document.getElementById("input-cal-freq"),
    calFreqReadout: document.getElementById("cal-freq-readout"),
    btnCalPlayStop: document.getElementById("btn-cal-play-stop"),
    calLevelBtns: Array.from(document.querySelectorAll(".cal-level-btn")),
    btnStereoCheck: document.getElementById("btn-stereo-check"),
    btnLoadDemo: document.getElementById("btn-load-demo"),
    btnImportJson: document.getElementById("btn-import-json-setup"),
    fileImportJson: document.getElementById("file-import-json"),
    btnResetAll: document.getElementById("btn-reset-all"),
    btnStartSession: document.getElementById("btn-start-session"),

    // Test
    testPersonTabs: document.getElementById("test-person-tabs"),
    btnRestartPerson: document.getElementById("btn-restart-person"),
    btnGoResults: document.getElementById("btn-go-results"),
    stagePersonDot: document.getElementById("stage-person-dot"),
    stagePersonName: document.getElementById("stage-person-name"),
    stageProgressText: document.getElementById("stage-progress-text"),
    stageProgressBar: document.getElementById("stage-progress-bar"),
    stageEarLabel: document.getElementById("stage-ear-label"),
    stageFreqLabel: document.getElementById("stage-freq-label"),
    stageTrialLabel: document.getElementById("stage-trial-label"),
    soundVisualizer: document.getElementById("sound-visualizer"),
    liveDbSlider: document.getElementById("live-db-slider"),
    liveDbValue: document.getElementById("live-db-value"),
    stageInstruction: document.getElementById("stage-instruction"),
    stageFeedback: document.getElementById("stage-feedback"),
    btnStartResume: document.getElementById("btn-start-resume"),
    btnHear: document.getElementById("btn-hear"),
    btnSkipFreq: document.getElementById("btn-skip-freq"),
    btnPause: document.getElementById("btn-pause"),
    btnNextPerson: document.getElementById("btn-next-person"),

    // Results
    resultsEarFilterWrap: document.getElementById("results-ear-filter-wrap"),
    btnEarFilterLeft: document.getElementById("btn-ear-filter-left"),
    btnEarFilterRight: document.getElementById("btn-ear-filter-right"),
    toggleShowBoxplots: document.getElementById("toggle-show-boxplots"),
    toggleShowMeans: document.getElementById("toggle-show-means"),
    toggleAudiogramAxis: document.getElementById("toggle-audiogram-axis"),
    toggleShowPoints: document.getElementById("toggle-show-points"),
    toggleComparisonBands: document.getElementById("toggle-comparison-bands"),
    wrapToggleLrDiff: document.getElementById("wrap-toggle-lr-diff"),
    toggleShowLrDiff: document.getElementById("toggle-show-lr-diff"),
    btnSelectAllPersons: document.getElementById("btn-select-all-persons"),
    btnSelectNonePersons: document.getElementById("btn-select-none-persons"),
    personFilterChips: document.getElementById("person-filter-chips"),
    btnExportCsv: document.getElementById("btn-export-csv"),
    btnExportJson: document.getElementById("btn-export-json"),
    btnDownloadComparisonSvg: document.getElementById("btn-download-comparison-svg"),
    resultsEmpty: document.getElementById("results-empty"),
    resultsContent: document.getElementById("results-content"),
    btnEmptyGoTest: document.getElementById("btn-empty-go-test"),
    btnEmptyLoadDemo: document.getElementById("btn-empty-load-demo"),
    summaryCards: document.getElementById("summary-cards"),
    comparisonLegend: document.getElementById("comparison-legend"),
    comparisonChartContainer: document.getElementById("comparison-chart-container"),
    resultsTableContainer: document.getElementById("results-table-container"),
    tooltip: document.getElementById("chart-tooltip")
  };

  // ==================== NAVIGATION ====================
  let currentView = "setup";

  function switchView(viewName) {
    if (currentView === "test" && viewName !== "test") {
      stopRunner();
    }
    if (viewName !== "setup") {
      stopCalibrationTone();
    }
    currentView = viewName;

    Object.entries(views).forEach(([k, v]) => v.classList.toggle("active", k === viewName));
    Object.entries(navBtns).forEach(([k, b]) => b.classList.toggle("active", k === viewName));

    if (viewName === "setup") renderSetup();
    if (viewName === "test") renderTestView();
    if (viewName === "results") renderResultsView();
  }

  Object.entries(navBtns).forEach(([name, btn]) => {
    btn.addEventListener("click", () => switchView(name));
  });

  // ==================== HELPERS ====================
  function getTotalTrialsTarget() {
    return state.frequencies.length * state.config.trialsPerFreq * getActiveChannels().length;
  }

  function getPersonCompletedCount(person) {
    let count = 0;
    const channels = getActiveChannels();
    channels.forEach((ch) => {
      state.frequencies.forEach((freq) => {
        if (isFreqSkipped(person, freq, ch)) {
          count += state.config.trialsPerFreq;
        } else {
          const arr = getTrials(person, freq, ch);
          count += Math.min(arr.length, state.config.trialsPerFreq);
        }
      });
    });
    return count;
  }

  function hasAnyMeasurements() {
    const channels = getActiveChannels();
    return state.persons.some((p) =>
      channels.some((ch) => state.frequencies.some((f) => getTrials(p, f, ch).length > 0))
    );
  }

  // ==================== SETUP VIEW ====================
  function flashSavedIndicator(customText) {
    if (!els.prefsSavedIndicator) return;
    els.prefsSavedIndicator.textContent = customText || "✓ Saved locally";
    els.prefsSavedIndicator.style.opacity = "1";
    if (savedIndicatorTimer) clearTimeout(savedIndicatorTimer);
    savedIndicatorTimer = setTimeout(() => {
      if (els.prefsSavedIndicator) {
        els.prefsSavedIndicator.textContent = "✓ Saved locally";
      }
    }, 2000);
  }

  function renderPresetSelector() {
    if (!els.selectPreset) return;
    const prev = els.selectPreset.value;
    els.selectPreset.innerHTML = '<option value="">— Load Preset —</option>';
    presets.forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.id;
      const earTxt = p.config.earMode === "separate" ? "L/R" : "Stereo";
      opt.textContent = `${p.name} (${p.config.personCount} ppl, ${p.config.freqCount} freq, ${p.config.trialsPerFreq}×, ${earTxt})`;
      els.selectPreset.appendChild(opt);
    });
    if (presets.some((p) => p.id === prev)) {
      els.selectPreset.value = prev;
    }
    els.btnDeletePreset.classList.toggle("hidden", !els.selectPreset.value);
  }

  function applyConfigObject(newCfg, customFrequencies) {
    state.config = Object.assign({}, state.config, newCfg);
    if (Array.isArray(customFrequencies) && customFrequencies.length >= 2) {
      state.frequencies = [...customFrequencies].sort((a, b) => a - b);
      state.config.freqCount = state.frequencies.length;
    } else {
      state.frequencies = generateFrequencies(
        state.config.minFreq,
        state.config.maxFreq,
        state.config.freqCount
      );
    }
    while (state.persons.length < state.config.personCount) {
      state.persons.push(createPerson(state.persons.length));
    }
    if (state.persons.length > state.config.personCount) {
      state.persons = state.persons.slice(0, state.config.personCount);
    }
    if (state.activePersonIndex >= state.persons.length) {
      state.activePersonIndex = 0;
    }
    saveState();
    saveStoredPrefs(state.config, viewPrefs, state.frequencies);
    renderSetup();
  }

  function getSelectedEarMode() {
    const checked = els.earModeRadios.find((r) => r.checked);
    return checked && checked.value === "separate" ? "separate" : "both";
  }

  function setSelectedEarMode(mode) {
    const target = mode === "separate" ? "separate" : "both";
    els.earModeRadios.forEach((r) => {
      r.checked = r.value === target;
    });
  }

  function syncConfigFromInputs(redistributeFrequencies) {
    const personCount = Math.max(1, Math.min(10, parseInt(els.personCount.value, 10) || 1));
    const rampSpeed = Math.max(1, Math.min(20, Number(els.rampSpeed.value) || 6));
    updateRampSpeedReadout(rampSpeed);
    const earMode = getSelectedEarMode();
    const orderMode = els.orderMode.value === "ascending" ? "ascending" : "shuffled";
    const previewTone = Boolean(els.previewTone.checked);

    state.config = {
      ...state.config,
      personCount,
      rampSpeed,
      earMode,
      orderMode,
      previewTone
    };

    if (redistributeFrequencies === true) {
      state.frequencies = generateFrequencies(
        state.config.minFreq,
        state.config.maxFreq,
        state.config.freqCount
      );
      state.config.freqCount = state.frequencies.length;
    }

    while (state.persons.length < personCount) {
      state.persons.push(createPerson(state.persons.length));
    }
    if (state.persons.length > personCount) {
      state.persons = state.persons.slice(0, personCount);
    }
    if (state.activePersonIndex >= state.persons.length) {
      state.activePersonIndex = 0;
    }

    saveState();
    saveStoredPrefs(state.config, viewPrefs, state.frequencies);
    renderSetupListsAndPreview();
  }

  function setFreqCountGraphical(newCount) {
    const clamped = Math.max(2, Math.min(20, newCount));
    state.config.freqCount = clamped;
    state.frequencies = generateFrequencies(state.config.minFreq, state.config.maxFreq, clamped);
    state.config.freqCount = state.frequencies.length;
    saveState();
    saveStoredPrefs(state.config, viewPrefs, state.frequencies);
    renderSetupListsAndPreview();
  }

  function setTrialsPerFreqGraphical(newTrials) {
    const clamped = Math.max(1, Math.min(15, newTrials));
    state.config.trialsPerFreq = clamped;
    saveState();
    saveStoredPrefs(state.config, viewPrefs, state.frequencies);
    renderSetupListsAndPreview();
  }

  function renderTrialsDotPicker() {
    if (!els.trialsDotPicker) return;
    els.previewTrialsCount.textContent = state.config.trialsPerFreq + "×";
    els.trialsDotPicker.innerHTML = "";
    const maxDots = Math.max(10, state.config.trialsPerFreq);
    for (let i = 1; i <= maxDots; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "trial-dot-btn" + (i <= state.config.trialsPerFreq ? " active" : "");
      btn.title = `${i} trial${i === 1 ? "" : "s"} per frequency`;
      btn.setAttribute("aria-label", `${i} trials per frequency`);
      btn.addEventListener("click", () => setTrialsPerFreqGraphical(i));
      els.trialsDotPicker.appendChild(btn);
    }
  }

  function updateRampSpeedReadout(speed) {
    if (!els.rampSpeedReadout) return;
    const val = Math.max(1, Math.min(20, Number(speed) || 6));
    els.rampSpeedReadout.textContent = `${val.toFixed(1)} dB/s`;
  }

  function renderSetup() {
    els.personCount.value = state.config.personCount;
    els.rampSpeed.value = String(state.config.rampSpeed);
    updateRampSpeedReadout(state.config.rampSpeed);
    setSelectedEarMode(state.config.earMode || "both");
    els.orderMode.value = state.config.orderMode;
    els.previewTone.checked = state.config.previewTone !== false;
    renderPresetSelector();
    renderSetupListsAndPreview();
  }

  // ==================== INTERACTIVE FREQUENCY BAND EDITOR ====================
  const SVG_NS = "http://www.w3.org/2000/svg";
  const FULL_MIN_HZ = 20;
  const FULL_MAX_HZ = 20000;
  const BAND_TICKS = [20, 30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 8000, 12000, 16000, 20000];

  function svgEl(tag, attrs, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  /**
   * Approximate human hearing sensitivity contour (0..1) for visual frequency curve placement.
   */
  function hearingContourValue(freq) {
    const logF = Math.log10(Math.max(FULL_MIN_HZ, Math.min(FULL_MAX_HZ, freq)));
    const dist = logF - 3.45;
    const bell = Math.exp(-(dist * dist) / 1.35);
    return 0.24 + 0.66 * bell;
  }

  let activeDragIdx = -1;
  let activeRangeDrag = null; // "min" | "max" | null
  let suppressNextBandClick = false;

  function renderInteractiveFrequencyBand() {
    const container = els.freqBandContainer;
    if (!container) return;

    const width = 1120;
    const height = 220;
    const pad = { left: 32, right: 32, top: 36, bottom: 32 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const fullLogMin = Math.log10(FULL_MIN_HZ);
    const fullLogMax = Math.log10(FULL_MAX_HZ);
    const fullLogSpan = fullLogMax - fullLogMin;

    const freqToX = (f) => {
      const clamped = Math.max(FULL_MIN_HZ, Math.min(FULL_MAX_HZ, f));
      return pad.left + ((Math.log10(clamped) - fullLogMin) / fullLogSpan) * plotW;
    };
    const xToFreq = (x) => {
      const t = Math.max(0, Math.min(1, (x - pad.left) / plotW));
      return roundFrequency(Math.pow(10, fullLogMin + t * fullLogSpan));
    };
    const clientXToSvgX = (clientX) => {
      const liveSvg = container.querySelector("svg");
      const rect = (liveSvg || container).getBoundingClientRect();
      if (!rect.width) return pad.left;
      return ((clientX - rect.left) / rect.width) * width;
    };
    const freqToY = (f) => {
      const v = hearingContourValue(f);
      return pad.top + (1 - v) * plotH;
    };

    const minF = Math.max(FULL_MIN_HZ, Math.min(FULL_MAX_HZ - 100, state.config.minFreq));
    const maxF = Math.max(minF + 100, Math.min(FULL_MAX_HZ, state.config.maxFreq));
    const xMinBound = freqToX(minF);
    const xMaxBound = freqToX(maxF);

    container.innerHTML = "";
    const svg = svgEl("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "group",
      "aria-label": "Interactive frequency band for configuring range, frequencies, and trials",
      style: "touch-action: none;"
    }, container);

    // Gradient & clip path for active band
    const defs = svgEl("defs", null, svg);
    const grad = svgEl("linearGradient", { id: "freqBandFill", x1: "0", y1: "0", x2: "0", y2: "1" }, defs);
    svgEl("stop", { offset: "0%", "stop-color": "#4f8cff", "stop-opacity": "0.36" }, grad);
    svgEl("stop", { offset: "100%", "stop-color": "#4f8cff", "stop-opacity": "0.03" }, grad);

    const clip = svgEl("clipPath", { id: "activeBandClip" }, defs);
    svgEl("rect", {
      x: xMinBound,
      y: pad.top,
      width: Math.max(1, xMaxBound - xMinBound),
      height: plotH
    }, clip);

    // Plot background (full 20 Hz - 20 kHz human hearing range)
    svgEl("rect", {
      x: pad.left,
      y: pad.top,
      width: plotW,
      height: plotH,
      fill: "#12151e",
      stroke: "#2a3042",
      "stroke-width": 1,
      rx: 8
    }, svg);

    // Gridlines & tick labels across full 20 Hz - 20 kHz
    let lastLabelX = -Infinity;
    BAND_TICKS.forEach((t) => {
      const x = freqToX(t);
      svgEl("line", {
        x1: x,
        x2: x,
        y1: pad.top,
        y2: pad.top + plotH,
        stroke: "#202636",
        "stroke-width": 1
      }, svg);

      if (x - lastLabelX >= 34 || t === FULL_MAX_HZ) {
        const lbl = svgEl("text", {
          x,
          y: pad.top + plotH + 18,
          "text-anchor": "middle",
          fill: t >= minF && t <= maxF ? "#cbd5e1" : "#5a647a",
          "font-size": 10
        }, svg);
        lbl.textContent = formatFreq(t);
        lastLabelX = x;
      }
    });

    // Full hearing sensitivity contour (dimmed outside active range, bright inside)
    const samples = 72;
    const curvePts = [];
    for (let i = 0; i <= samples; i++) {
      const f = Math.pow(10, fullLogMin + (i / samples) * fullLogSpan);
      curvePts.push({ x: freqToX(f), y: freqToY(f) });
    }
    const lineD = curvePts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
    const areaD = `${lineD} L ${(pad.left + plotW).toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${pad.left.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;

    svgEl("path", {
      d: lineD,
      fill: "none",
      stroke: "#3b4560",
      "stroke-width": 1.5,
      "stroke-dasharray": "3 3",
      "pointer-events": "none"
    }, svg);

    const activeGroup = svgEl("g", { "clip-path": "url(#activeBandClip)" }, svg);
    svgEl("path", { d: areaD, fill: "url(#freqBandFill)", "pointer-events": "none" }, activeGroup);
    svgEl("path", {
      d: lineD,
      fill: "none",
      stroke: "#4f8cff",
      "stroke-width": 2.2,
      "pointer-events": "none"
    }, activeGroup);

    // Dimmed curtains outside [minF, maxF]
    if (xMinBound > pad.left) {
      svgEl("rect", {
        x: pad.left,
        y: pad.top,
        width: xMinBound - pad.left,
        height: plotH,
        fill: "#0b0d14",
        "fill-opacity": 0.58,
        "pointer-events": "none"
      }, svg);
    }
    if (xMaxBound < pad.left + plotW) {
      svgEl("rect", {
        x: xMaxBound,
        y: pad.top,
        width: pad.left + plotW - xMaxBound,
        height: plotH,
        fill: "#0b0d14",
        "fill-opacity": 0.58,
        "pointer-events": "none"
      }, svg);
    }

    // Clickable active band area to add a frequency point
    const activeHit = svgEl("rect", {
      x: xMinBound,
      y: pad.top,
      width: Math.max(1, xMaxBound - xMinBound),
      height: plotH,
      fill: "transparent",
      style: "cursor: copy;"
    }, svg);

    activeHit.addEventListener("click", (ev) => {
      if (suppressNextBandClick) {
        suppressNextBandClick = false;
        return;
      }
      if (state.frequencies.length >= 20) return;
      const svgX = clientXToSvgX(ev.clientX);
      const newFreq = Math.max(minF, Math.min(maxF, xToFreq(svgX)));
      if (state.frequencies.includes(newFreq)) return;
      state.frequencies = [...state.frequencies, newFreq].sort((a, b) => a - b);
      state.config.freqCount = state.frequencies.length;
      saveState();
      saveStoredPrefs(state.config, viewPrefs, state.frequencies);
      renderSetupListsAndPreview();
    });

    // Vertical drop-lines, visual trials-per-freq dot stacks, & draggable frequency handles
    const handleLayer = svgEl("g", null, svg);
    const trialsCount = state.config.trialsPerFreq;

    state.frequencies.forEach((freq, idx) => {
      const cx = freqToX(freq);
      const cy = freqToY(freq);
      const isDragging = idx === activeDragIdx;

      svgEl("line", {
        x1: cx,
        x2: cx,
        y1: cy,
        y2: pad.top + plotH,
        stroke: isDragging ? "#93c5fd" : "#4f8cff",
        "stroke-width": isDragging ? 2 : 1.1,
        "stroke-opacity": isDragging ? 0.95 : 0.45,
        "pointer-events": "none"
      }, handleLayer);

      const maxDotSpace = Math.max(12, pad.top + plotH - cy - 16);
      const dotSpacing = Math.min(7, maxDotSpace / Math.max(1, trialsCount));
      for (let t = 0; t < trialsCount; t++) {
        const dotY = pad.top + plotH - 6 - t * dotSpacing;
        if (dotY <= cy + 10) break;
        svgEl("circle", {
          cx,
          cy: dotY,
          r: 2,
          fill: isDragging ? "#93c5fd" : "#4f8cff",
          "fill-opacity": 0.72,
          "pointer-events": "none"
        }, handleLayer);
      }

      if (isDragging) {
        const badge = svgEl("text", {
          x: cx,
          y: Math.max(15, cy - 14),
          "text-anchor": "middle",
          fill: "#ffffff",
          "font-size": 11,
          "font-weight": 700,
          "pointer-events": "none"
        }, handleLayer);
        badge.textContent = formatFreq(freq);
      }

      const circle = svgEl("circle", {
        cx,
        cy,
        r: isDragging ? 8.5 : 7,
        fill: isDragging ? "#ffffff" : "#4f8cff",
        stroke: isDragging ? "#4f8cff" : "#eef1f7",
        "stroke-width": isDragging ? 3 : 2,
        class: "freq-handle" + (isDragging ? " dragging" : "")
      }, handleLayer);

      const title = svgEl("title", null, circle);
      title.textContent = `${formatFreq(freq)} (${trialsCount}× trials) — Drag to move, double-click to remove`;

      circle.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        activeDragIdx = idx;
        let moved = false;

        const onMove = (moveEv) => {
          moved = true;
          const svgX = clientXToSvgX(moveEv.clientX);
          const curMin = state.config.minFreq;
          const curMax = state.config.maxFreq;
          const nextFreq = Math.max(curMin, Math.min(curMax, xToFreq(svgX)));
          if (state.frequencies[activeDragIdx] !== nextFreq) {
            state.frequencies[activeDragIdx] = nextFreq;
            renderInteractiveFrequencyBand();
            renderFreqChipsAndDuration();
          }
        };

        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          if (moved) {
            suppressNextBandClick = true;
            setTimeout(() => {
              suppressNextBandClick = false;
            }, 50);
          }
          activeDragIdx = -1;
          state.frequencies = Array.from(new Set(state.frequencies)).sort((a, b) => a - b);
          if (state.frequencies.length < 2) {
            state.frequencies = generateFrequencies(state.config.minFreq, state.config.maxFreq, 2);
          }
          state.config.freqCount = state.frequencies.length;
          saveState();
          saveStoredPrefs(state.config, viewPrefs, state.frequencies);
          renderSetupListsAndPreview();
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        renderInteractiveFrequencyBand();
      });

      circle.addEventListener("dblclick", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (state.frequencies.length <= 2) return;
        state.frequencies.splice(idx, 1);
        state.config.freqCount = state.frequencies.length;
        saveState();
        saveStoredPrefs(state.config, viewPrefs, state.frequencies);
        renderSetupListsAndPreview();
      });
    });

    // Draggable Lower & Upper Cutoff Frequency Handles (minFreq / maxFreq)
    const rangeLayer = svgEl("g", null, svg);
    [
      { side: "min", freq: minF, x: xMinBound, label: formatFreq(minF) },
      { side: "max", freq: maxF, x: xMaxBound, label: formatFreq(maxF) }
    ].forEach(({ side, x, label }) => {
      const isDragging = activeRangeDrag === side;
      const color = "#f59e0b";

      svgEl("line", {
        x1: x,
        x2: x,
        y1: pad.top - 4,
        y2: pad.top + plotH + 4,
        stroke: color,
        "stroke-width": isDragging ? 2.8 : 2,
        "pointer-events": "none"
      }, rangeLayer);

      const pillW = Math.max(46, label.length * 6.8 + 10);
      const pillX = Math.max(4, Math.min(width - pillW - 4, x - pillW / 2));
      const handleGroup = svgEl("g", {
        class: "range-handle" + (isDragging ? " dragging" : "")
      }, rangeLayer);

      svgEl("rect", {
        x: pillX,
        y: 6,
        width: pillW,
        height: 20,
        rx: 6,
        fill: isDragging ? color : "#292216",
        stroke: color,
        "stroke-width": 1.4
      }, handleGroup);

      const txt = svgEl("text", {
        x: pillX + pillW / 2,
        y: 19.5,
        "text-anchor": "middle",
        fill: isDragging ? "#0f1117" : "#fcd34d",
        "font-size": 10.5,
        "font-weight": 700,
        "pointer-events": "none"
      }, handleGroup);
      txt.textContent = label;

      svgEl("rect", {
        x: x - 11,
        y: pad.top - 4,
        width: 22,
        height: plotH + 8,
        fill: "transparent"
      }, handleGroup);

      svgEl("rect", {
        x: x - 4,
        y: pad.top + plotH / 2 - 11,
        width: 8,
        height: 22,
        rx: 4,
        fill: color,
        stroke: "#0f1117",
        "stroke-width": 1.2
      }, handleGroup);

      const title = svgEl("title", null, handleGroup);
      title.textContent =
        side === "min"
          ? `Lower cutoff frequency: ${label} — Drag to adjust`
          : `Upper cutoff frequency: ${label} — Drag to adjust`;

      handleGroup.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        activeRangeDrag = side;
        const targetCount = state.config.freqCount;
        let moved = false;

        const onMove = (moveEv) => {
          moved = true;
          const svgX = clientXToSvgX(moveEv.clientX);
          const rawF = xToFreq(svgX);

          if (side === "min") {
            const maxAllowedMin = Math.max(FULL_MIN_HZ, Math.min(state.config.maxFreq - 100, Math.floor(state.config.maxFreq / 1.5)));
            const clamped = Math.max(FULL_MIN_HZ, Math.min(maxAllowedMin, rawF));
            if (clamped !== state.config.minFreq) {
              state.config.minFreq = clamped;
              state.frequencies = generateFrequencies(
                state.config.minFreq,
                state.config.maxFreq,
                targetCount
              );
              renderInteractiveFrequencyBand();
              renderFreqChipsAndDuration();
            }
          } else {
            const minAllowedMax = Math.min(FULL_MAX_HZ, Math.max(state.config.minFreq + 100, Math.ceil(state.config.minFreq * 1.5)));
            const clamped = Math.max(minAllowedMax, Math.min(FULL_MAX_HZ, rawF));
            if (clamped !== state.config.maxFreq) {
              state.config.maxFreq = clamped;
              state.frequencies = generateFrequencies(
                state.config.minFreq,
                state.config.maxFreq,
                targetCount
              );
              renderInteractiveFrequencyBand();
              renderFreqChipsAndDuration();
            }
          }
        };

        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          if (moved) {
            suppressNextBandClick = true;
            setTimeout(() => {
              suppressNextBandClick = false;
            }, 50);
          }
          activeRangeDrag = null;
          state.config.freqCount = state.frequencies.length;
          saveState();
          saveStoredPrefs(state.config, viewPrefs, state.frequencies);
          renderSetupListsAndPreview();
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        renderInteractiveFrequencyBand();
      });
    });
  }

  function renderFreqChipsAndDuration() {
    els.previewFreqTotal.textContent = String(state.frequencies.length);
    els.freqChips.innerHTML = "";
    const sortedFreqs = [...state.frequencies].sort((a, b) => a - b);

    sortedFreqs.forEach((freq) => {
      const chip = document.createElement("div");
      chip.className = "freq-edit-chip";

      const inp = document.createElement("input");
      inp.type = "number";
      inp.min = String(FULL_MIN_HZ);
      inp.max = String(FULL_MAX_HZ);
      inp.step = "1";
      inp.value = String(freq);
      inp.setAttribute("aria-label", `Edit frequency ${freq} Hz`);

      const commitEdit = () => {
        const parsed = Math.round(Number(inp.value));
        if (!Number.isFinite(parsed)) {
          inp.value = String(freq);
          return;
        }
        const clamped = Math.max(FULL_MIN_HZ, Math.min(FULL_MAX_HZ, parsed));
        if (clamped === freq) return;

        // Replace this exact frequency entry
        const idx = state.frequencies.indexOf(freq);
        if (idx !== -1) {
          state.frequencies[idx] = clamped;
        }
        state.frequencies = Array.from(new Set(state.frequencies)).sort((a, b) => a - b);
        state.config.freqCount = state.frequencies.length;

        // Expand cutoff bounds automatically if manual Hz lies outside current bounds
        if (clamped < state.config.minFreq) state.config.minFreq = clamped;
        if (clamped > state.config.maxFreq) state.config.maxFreq = clamped;

        saveState();
        saveStoredPrefs(state.config, viewPrefs, state.frequencies);
        renderSetupListsAndPreview();
      };

      inp.addEventListener("change", commitEdit);
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          inp.blur();
        }
      });

      const unit = document.createElement("span");
      unit.className = "freq-edit-unit";
      unit.textContent = "Hz";

      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "freq-edit-remove";
      rmBtn.textContent = "×";
      rmBtn.title = `Remove ${freq} Hz`;
      rmBtn.disabled = state.frequencies.length <= 2;
      rmBtn.addEventListener("click", () => {
        if (state.frequencies.length <= 2) return;
        const idx = state.frequencies.indexOf(freq);
        if (idx !== -1) state.frequencies.splice(idx, 1);
        state.config.freqCount = state.frequencies.length;
        saveState();
        saveStoredPrefs(state.config, viewPrefs, state.frequencies);
        renderSetupListsAndPreview();
      });

      chip.append(inp, unit, rmBtn);
      els.freqChips.appendChild(chip);
    });

    const target = getTotalTrialsTarget();
    const previewTotalSec =
      state.config.previewTone !== false ? state.frequencies.length * getActiveChannels().length * 1.1 : 0;
    const avgSecPerTrial = 1.2 + (32 / state.config.rampSpeed);
    const totalSec = Math.round(target * avgSecPerTrial + previewTotalSec);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const earNote = state.config.earMode === "separate" ? " (Left + Right)" : "";
    els.previewDurationEst.textContent =
      `approx. ${mins > 0 ? mins + " min " : ""}${secs} s per person (${target} trials${earNote})`;
  }

  function handleAddManualFrequency() {
    if (!els.inputAddFreq) return;
    if (state.frequencies.length >= 20) {
      alert("A maximum of 20 frequencies is supported at once.");
      return;
    }
    const parsed = Math.round(Number(els.inputAddFreq.value));
    if (!Number.isFinite(parsed) || parsed < FULL_MIN_HZ || parsed > FULL_MAX_HZ) {
      alert(`Please enter a frequency between ${FULL_MIN_HZ} Hz and ${FULL_MAX_HZ} Hz.`);
      return;
    }
    if (!state.frequencies.includes(parsed)) {
      state.frequencies = [...state.frequencies, parsed].sort((a, b) => a - b);
      state.config.freqCount = state.frequencies.length;
      if (parsed < state.config.minFreq) state.config.minFreq = parsed;
      if (parsed > state.config.maxFreq) state.config.maxFreq = parsed;
      saveState();
      saveStoredPrefs(state.config, viewPrefs, state.frequencies);
      renderSetupListsAndPreview();
      flashSavedIndicator(`✓ Added ${formatFreq(parsed)}`);
    }
    els.inputAddFreq.value = "";
    els.inputAddFreq.focus();
  }

  function renderSetupListsAndPreview() {
    const target = getTotalTrialsTarget();
    els.personList.innerHTML = "";
    state.persons.forEach((person, idx) => {
      const done = getPersonCompletedCount(person);
      const row = document.createElement("div");
      row.className = "person-row";

      const dot = document.createElement("span");
      dot.className = "color-dot";
      dot.style.background = person.color;

      const input = document.createElement("input");
      input.type = "text";
      input.value = person.name;
      input.maxLength = 32;
      input.placeholder = `Person ${idx + 1}`;
      input.setAttribute("aria-label", `Name for Person ${idx + 1}`);
      input.addEventListener("input", () => {
        person.name = input.value.trim() || `Person ${idx + 1}`;
        saveState();
      });

      const badge = document.createElement("span");
      badge.className = "person-status-badge" + (done >= target && target > 0 ? " done" : "");
      badge.textContent = `${done}/${target} trials`;

      row.append(dot, input, badge);
      els.personList.appendChild(row);
    });

    renderTrialsDotPicker();
    renderInteractiveFrequencyBand();
    renderFreqChipsAndDuration();
  }

  [
    els.personCount,
    els.rampSpeed,
    ...els.earModeRadios,
    els.orderMode,
    els.previewTone
  ].forEach((input) => {
    input.addEventListener("change", () => syncConfigFromInputs(false));
  });

  els.rampSpeed.addEventListener("input", () => {
    const val = Math.max(1, Math.min(20, Number(els.rampSpeed.value) || 6));
    state.config.rampSpeed = val;
    updateRampSpeedReadout(val);
    renderFreqChipsAndDuration();
  });

  els.btnFreqDec.addEventListener("click", () => setFreqCountGraphical(state.config.freqCount - 1));
  els.btnFreqInc.addEventListener("click", () => setFreqCountGraphical(state.config.freqCount + 1));
  els.btnTrialsDec.addEventListener("click", () => setTrialsPerFreqGraphical(state.config.trialsPerFreq - 1));
  els.btnTrialsInc.addEventListener("click", () => setTrialsPerFreqGraphical(state.config.trialsPerFreq + 1));

  els.btnAddFreq.addEventListener("click", handleAddManualFrequency);
  els.inputAddFreq.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      handleAddManualFrequency();
    }
  });

  els.btnDistributeFreqs.addEventListener("click", () => {
    syncConfigFromInputs(true);
    flashSavedIndicator("✓ Distributed evenly");
  });

  els.btnResetParams.addEventListener("click", () => {
    const defaults = {
      freqCount: 8,
      trialsPerFreq: 5,
      minFreq: 100,
      maxFreq: 16000,
      rampSpeed: 6,
      earMode: "both",
      orderMode: "shuffled",
      previewTone: true
    };
    state.config = { ...state.config, ...defaults };
    state.frequencies = generateFrequencies(defaults.minFreq, defaults.maxFreq, defaults.freqCount);
    state.config.freqCount = state.frequencies.length;
    if (els.selectPreset) {
      els.selectPreset.value = "";
      els.btnDeletePreset.classList.add("hidden");
    }
    saveState();
    saveStoredPrefs(state.config, viewPrefs, state.frequencies);
    renderSetup();
    flashSavedIndicator("✓ Defaults restored");
  });

  els.btnSavePreset.addEventListener("click", () => {
    syncConfigFromInputs(false);
    const defaultName = `Preset ${presets.length + 1}`;
    const name = prompt("Name for this preset:", defaultName);
    if (!name || !name.trim()) return;
    const cleanName = name.trim().slice(0, 40);
    const existing = presets.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      existing.config = { ...state.config };
      existing.frequencies = [...state.frequencies];
      existing.updatedAt = new Date().toISOString();
    } else {
      presets.push({
        id: "preset_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        name: cleanName,
        config: { ...state.config },
        frequencies: [...state.frequencies],
        updatedAt: new Date().toISOString()
      });
    }
    savePresets(presets);
    renderPresetSelector();
    const saved = presets.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    if (saved) {
      els.selectPreset.value = saved.id;
      els.btnDeletePreset.classList.remove("hidden");
    }
    flashSavedIndicator(`✓ Saved “${cleanName}”`);
  });

  els.selectPreset.addEventListener("change", () => {
    const id = els.selectPreset.value;
    els.btnDeletePreset.classList.toggle("hidden", !id);
    if (!id) return;
    const found = presets.find((p) => p.id === id);
    if (found && found.config) {
      applyConfigObject(found.config, found.frequencies);
      els.selectPreset.value = id;
      els.btnDeletePreset.classList.remove("hidden");
      flashSavedIndicator(`✓ Loaded “${found.name}”`);
    }
  });

  els.btnDeletePreset.addEventListener("click", () => {
    const id = els.selectPreset.value;
    const found = presets.find((p) => p.id === id);
    if (!found) return;
    if (!confirm(`Delete saved preset “${found.name}”?`)) return;
    presets = presets.filter((p) => p.id !== id);
    savePresets(presets);
    els.selectPreset.value = "";
    renderPresetSelector();
  });

  // ==================== OS/DAC CALIBRATION PANEL ====================
  let calPlaying = false;

  function getCalibrationFreqHz() {
    const logVal = Number(els.inputCalFreq.value);
    return roundFrequency(Math.pow(10, Number.isFinite(logVal) ? logVal : 3));
  }

  function updateCalibrationUI() {
    const db = Number(els.inputCalDb.value);
    const freqHz = getCalibrationFreqHz();
    els.calDbReadout.textContent = `${db} dBFS`;
    els.calFreqReadout.textContent = formatFreq(freqHz);
    els.calLevelBtns.forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.db) === db);
    });
    if (calPlaying) {
      els.btnCalPlayStop.textContent = `■ Stop Reference Tone (${formatFreq(freqHz)})`;
      els.btnCalPlayStop.classList.remove("btn-primary");
      els.btnCalPlayStop.classList.add("btn-secondary");
    } else {
      els.btnCalPlayStop.textContent = `▶ Start Reference Tone (${formatFreq(freqHz)})`;
      els.btnCalPlayStop.classList.remove("btn-secondary");
      els.btnCalPlayStop.classList.add("btn-primary");
    }
  }

  function stopCalibrationTone() {
    if (!calPlaying) return;
    audio.stop();
    calPlaying = false;
    updateCalibrationUI();
  }

  function startOrUpdateCalibrationTone(db) {
    els.inputCalDb.value = String(db);
    const freqHz = getCalibrationFreqHz();
    try {
      if (calPlaying) {
        audio.setCalibrationDb(db);
      } else {
        audio.startContinuousCalibration(db, freqHz, "both");
        calPlaying = true;
      }
      updateCalibrationUI();
    } catch (err) {
      alert(err.message);
      stopCalibrationTone();
    }
  }

  els.btnToggleCalPanel.addEventListener("click", () => {
    const isHidden = els.calibrationPanel.classList.toggle("hidden");
    if (isHidden) {
      stopCalibrationTone();
    } else {
      updateCalibrationUI();
    }
  });

  els.btnCloseCalPanel.addEventListener("click", () => {
    stopCalibrationTone();
    els.calibrationPanel.classList.add("hidden");
  });

  els.btnCalPlayStop.addEventListener("click", () => {
    if (calPlaying) {
      stopCalibrationTone();
    } else {
      startOrUpdateCalibrationTone(Number(els.inputCalDb.value));
    }
  });

  els.inputCalDb.addEventListener("input", () => {
    const db = Number(els.inputCalDb.value);
    if (calPlaying) {
      audio.setCalibrationDb(db);
    }
    updateCalibrationUI();
  });

  els.inputCalFreq.addEventListener("input", () => {
    const freqHz = getCalibrationFreqHz();
    if (calPlaying) {
      audio.setCalibrationFrequency(freqHz);
    }
    updateCalibrationUI();
  });

  els.calLevelBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const db = Number(btn.dataset.db);
      startOrUpdateCalibrationTone(db);
    });
  });

  els.btnStereoCheck.addEventListener("click", () => {
    stopCalibrationTone();
    els.btnStereoCheck.disabled = true;
    try {
      audio.playStereoCheck(
        (step) => {
          els.btnStereoCheck.textContent = step === "left" ? "Playing LEFT..." : "Playing RIGHT...";
        },
        () => {
          els.btnStereoCheck.disabled = false;
          els.btnStereoCheck.textContent = "Check Left / Right";
        }
      );
    } catch (err) {
      alert(err.message);
      els.btnStereoCheck.disabled = false;
      els.btnStereoCheck.textContent = "Check Left / Right";
    }
  });

  els.btnStartSession.addEventListener("click", () => {
    syncConfigFromInputs(false);
    switchView("test");
  });

  els.btnResetAll.addEventListener("click", () => {
    if (!confirm("Clear all measurement data? (Your saved preferences and presets will be kept.)")) return;
    stopRunner();
    state = createDefaultState();
    saveState();
    renderSetup();
  });

  // ==================== DEMO DATA ====================
  function loadDemoData() {
    stopRunner();
    const earMode = els.earModeRadios.length ? getSelectedEarMode() : state.config.earMode;
    const config = {
      personCount: 3,
      freqCount: 8,
      trialsPerFreq: 5,
      minFreq: 100,
      maxFreq: 16000,
      rampSpeed: 6,
      earMode,
      orderMode: "shuffled",
      previewTone: true
    };
    const freqs = generateFrequencies(config.minFreq, config.maxFreq, config.freqCount);

    const profiles = [
      {
        name: "Anna (24 y)",
        color: PALETTE[0],
        both:  [-47, -53, -58, -61, -60, -56, -50, -39],
        left:  [-47, -53, -58, -61, -60, -56, -50, -39],
        right: [-46, -52, -57, -60, -59, -55, -48, -37],
        spread: 2.6
      },
      {
        name: "Lucas (38 y)",
        color: PALETTE[1],
        both:  [-44, -50, -55, -57, -54, -47, -37, -23],
        left:  [-45, -51, -56, -58, -55, -48, -39, -25],
        // Slight right-ear dip in upper mids/highs to illustrate L vs R comparison
        right: [-43, -49, -53, -54, -47, -38, -28, -17],
        spread: 3.2
      },
      {
        name: "Martin (56 y)",
        color: PALETTE[2],
        both:  [-42, -48, -51, -52, -46, -36, -24, -10],
        left:  [-42, -48, -51, -52, -46, -37, -25, -11],
        right: [-41, -47, -50, -50, -44, -33, -21, -8],
        spread: 3.8
      }
    ];

    const offsets = [-1.15, -0.45, 0.05, 0.55, 1.05];

    const persons = profiles.map((prof, idx) => {
      const p = createPerson(idx, prof.name);
      p.color = prof.color;
      ["both", "left", "right"].forEach((ch, cIdx) => {
        freqs.forEach((f, fIdx) => {
          const base = prof[ch][fIdx] ?? -45;
          p.measurements[ch][String(f)] = offsets.map((off, tIdx) => {
            const jitter = Math.sin((idx + 1) * 7 + (fIdx + 1) * 13 + (cIdx + 1) * 11 + tIdx * 5) * 0.9;
            const db = Math.max(-84, Math.min(-3, Math.round((base + off * prof.spread + jitter) * 10) / 10));
            return { db, notHeard: false };
          });
        });
      });
      return p;
    });

    state = {
      config,
      frequencies: freqs,
      persons,
      activePersonIndex: 0
    };
    saveState();
    switchView("results");
  }

  els.btnLoadDemo.addEventListener("click", loadDemoData);
  els.btnEmptyLoadDemo.addEventListener("click", loadDemoData);

  // ==================== TEST VIEW & RUNNER ====================
  function buildQueueForPerson(person) {
    const remaining = [];
    const channels = getActiveChannels();

    channels.forEach((channel) => {
      state.frequencies.forEach((freq) => {
        if (isFreqSkipped(person, freq, channel)) return;
        const existing = getTrials(person, freq, channel);
        const missing = Math.max(0, state.config.trialsPerFreq - existing.length);
        for (let i = 0; i < missing; i++) {
          remaining.push({ freq, channel });
        }
      });
    });

    if (state.config.orderMode === "shuffled") {
      for (let i = remaining.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
      }
    }
    return remaining;
  }

  function stopRunner() {
    if (runner.delayTimer) {
      clearTimeout(runner.delayTimer);
      runner.delayTimer = null;
    }
    audio.stop();
    runner.phase = "idle";
    runner.currentItem = null;
  }

  function renderTestView() {
    stopRunner();
    renderPersonSidebar();
    updateStageUI();
  }

  function renderPersonSidebar() {
    const target = getTotalTrialsTarget();
    els.testPersonTabs.innerHTML = "";

    state.persons.forEach((person, idx) => {
      const done = getPersonCompletedCount(person);
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "person-tab" + (idx === state.activePersonIndex ? " active" : "");

      const left = document.createElement("div");
      left.className = "person-tab-left";

      const dot = document.createElement("span");
      dot.className = "color-dot";
      dot.style.background = person.color;

      const name = document.createElement("span");
      name.className = "person-tab-name";
      name.textContent = person.name;

      left.append(dot, name);

      const meta = document.createElement("span");
      meta.className = "person-tab-meta";
      meta.textContent = done >= target ? "Done ✓" : `${done}/${target}`;

      tab.append(left, meta);
      tab.addEventListener("click", () => {
        if (idx === state.activePersonIndex) return;
        stopRunner();
        state.activePersonIndex = idx;
        saveState();
        renderPersonSidebar();
        updateStageUI();
      });

      els.testPersonTabs.appendChild(tab);
    });
  }

  function setFeedback(text, kind) {
    els.stageFeedback.textContent = text || "";
    els.stageFeedback.className = "stage-feedback" + (kind ? " " + kind : "");
  }

  function updateEarPill(channel) {
    els.stageEarLabel.classList.remove("pill-ear-left", "pill-ear-right", "pill-ear-both");
    if (channel === "left") {
      els.stageEarLabel.textContent = EAR_LABELS.left;
      els.stageEarLabel.classList.add("pill-ear-left");
    } else if (channel === "right") {
      els.stageEarLabel.textContent = EAR_LABELS.right;
      els.stageEarLabel.classList.add("pill-ear-right");
    } else {
      els.stageEarLabel.textContent =
        state.config.earMode === "separate" ? "Left & Right" : EAR_LABELS.both;
      els.stageEarLabel.classList.add("pill-ear-both");
    }
  }

  function setLiveDbMeter(db, statusText) {
    if (!els.liveDbSlider || !els.liveDbValue) return;
    const minDb = window.HearingAudio.MIN_DB;
    const maxDb = window.HearingAudio.MAX_DB;
    els.liveDbSlider.min = String(minDb);
    els.liveDbSlider.max = String(maxDb);

    if (typeof db === "number" && Number.isFinite(db)) {
      const clamped = Math.max(minDb, Math.min(maxDb, db));
      els.liveDbSlider.value = clamped.toFixed(1);
      els.liveDbValue.textContent = statusText || `${db.toFixed(1)} dBFS`;
    } else {
      els.liveDbSlider.value = String(minDb);
      els.liveDbValue.textContent = statusText || "—";
    }
  }

  function updateStageUI() {
    const person = state.persons[state.activePersonIndex];
    if (!person) return;

    const target = getTotalTrialsTarget();
    const done = getPersonCompletedCount(person);
    const pct = target > 0 ? Math.min(100, (done / target) * 100) : 0;

    els.stagePersonDot.style.background = person.color;
    els.stagePersonName.textContent = person.name;
    els.stageProgressText.textContent = `${done} / ${target} trials`;
    els.stageProgressBar.style.width = pct.toFixed(1) + "%";

    els.soundVisualizer.classList.remove("preview", "waiting", "playing");

    if (done >= target && target > 0) {
      runner.phase = "done";
      updateEarPill("both");
      setLiveDbMeter(null, "—");
      els.stageFreqLabel.textContent = "Completed";
      els.stageTrialLabel.textContent = `${target} / ${target}`;
      els.stageInstruction.innerHTML =
        `All measurements for <strong>${escapeHtml(person.name)}</strong> are complete! ` +
        `Hand the headphones to the next person (do not change system volume) or view the results.`;
      els.btnStartResume.classList.add("hidden");
      els.btnHear.classList.add("hidden");
      els.btnSkipFreq.classList.add("hidden");
      els.btnPause.classList.add("hidden");

      const nextIncomplete = findNextIncompletePersonIndex();
      els.btnNextPerson.classList.toggle("hidden", nextIncomplete === -1);
      return;
    }

    els.btnNextPerson.classList.add("hidden");

    if (runner.phase === "idle" || runner.phase === "paused") {
      updateEarPill("both");
      setLiveDbMeter(null, "—");
      els.stageFreqLabel.textContent = runner.phase === "paused" ? "Paused" : "Ready";
      els.stageTrialLabel.textContent = `${done} / ${target}`;
      els.stageInstruction.innerHTML =
        `Click <strong>“${done > 0 ? "Resume" : "Start Measurement"}”</strong>. ` +
        `Each tone starts very quietly and gets louder over time. Click immediately or press <strong>Spacebar</strong> as soon as you hear it.`;
      els.btnStartResume.textContent = done > 0 ? "Resume Measurement" : "Start Measurement";
      els.btnStartResume.classList.remove("hidden");
      els.btnHear.classList.add("hidden");
      els.btnSkipFreq.classList.add("hidden");
      els.btnPause.classList.add("hidden");
    } else if ((runner.phase === "preview" || runner.phase === "waiting" || runner.phase === "playing") && runner.currentItem) {
      const { freq, channel } = runner.currentItem;
      const completedForPair = getTrials(person, freq, channel).length;
      updateEarPill(channel);
      els.stageFreqLabel.textContent = formatFreq(freq);
      els.stageTrialLabel.textContent = `Trial ${completedForPair + 1} of ${state.config.trialsPerFreq}`;

      if (runner.phase === "preview") {
        els.stageInstruction.textContent =
          `Orientation tone (${EAR_LABELS[channel]}): Remember this pitch — the quiet measurement will start shortly...`;
        els.soundVisualizer.classList.add("preview");
        setLiveDbMeter(window.HearingAudio.MAX_DB, "-0.5 dBFS (Orientation Tone)");
        els.btnHear.disabled = true;
      } else if (runner.phase === "waiting") {
        els.stageInstruction.textContent =
          `Measurement starting shortly (${EAR_LABELS[channel]}) — listen closely...`;
        els.soundVisualizer.classList.add("waiting");
        setLiveDbMeter(null, "Silence...");
        els.btnHear.disabled = false;
      } else {
        els.stageInstruction.textContent =
          `Tone playing (${EAR_LABELS[channel]}) and getting louder — click immediately as soon as you hear it!`;
        els.soundVisualizer.classList.add("playing");
        els.btnHear.disabled = false;
      }

      els.btnStartResume.classList.add("hidden");
      els.btnHear.classList.remove("hidden");
      els.btnSkipFreq.classList.remove("hidden");
      els.btnPause.classList.remove("hidden");
    }
  }

  function findNextIncompletePersonIndex() {
    const target = getTotalTrialsTarget();
    for (let offset = 1; offset < state.persons.length; offset++) {
      const idx = (state.activePersonIndex + offset) % state.persons.length;
      if (getPersonCompletedCount(state.persons[idx]) < target) {
        return idx;
      }
    }
    return -1;
  }

  function startOrResumeTest() {
    const person = state.persons[state.activePersonIndex];
    if (!person) return;

    try {
      audio.ensureContext();
    } catch (err) {
      alert(err.message);
      return;
    }

    runner.queue = buildQueueForPerson(person);
    if (!runner.queue.length) {
      updateStageUI();
      return;
    }

    setFeedback("", "");
    launchNextTrial();
  }

  function startWaitingAndRamp(afterPreview) {
    if (!runner.currentItem) return;
    runner.phase = "waiting";
    updateStageUI();

    const baseDelayMs = afterPreview ? 1000 : 700;
    const jitterMs = afterPreview ? 400 : 900;
    const delayMs = baseDelayMs + Math.floor(Math.random() * jitterMs);
    runner.delayTimer = setTimeout(() => {
      runner.delayTimer = null;
      if (runner.phase !== "waiting" || !runner.currentItem) return;

      runner.phase = "playing";
      updateStageUI();

      audio.startRamp(
        runner.currentItem.freq,
        state.config.rampSpeed,
        runner.currentItem.channel,
        (maxDb) => {
          recordTrialResult(maxDb, true);
        },
        (liveDb) => {
          if (runner.phase === "playing") {
            setLiveDbMeter(liveDb);
          }
        }
      );
    }, delayMs);
  }

  function launchNextTrial() {
    if (!runner.queue.length) {
      stopRunner();
      setFeedback("All measurements for this person are complete!", "ok");
      renderPersonSidebar();
      updateStageUI();
      return;
    }

    runner.currentItem = runner.queue[0];
    const person = state.persons[state.activePersonIndex];
    const isFirstTrialForFreq =
      person && getTrials(person, runner.currentItem.freq, runner.currentItem.channel).length === 0;

    if (state.config.previewTone !== false && isFirstTrialForFreq) {
      runner.phase = "preview";
      updateStageUI();
      audio.playPreviewTone(runner.currentItem.freq, runner.currentItem.channel, () => {
        if (runner.phase !== "preview") return;
        startWaitingAndRamp(true);
      });
    } else {
      startWaitingAndRamp(false);
    }
  }

  function recordTrialResult(dbValue, notHeard) {
    const person = state.persons[state.activePersonIndex];
    if (!person || !runner.currentItem) return;

    const { freq, channel } = runner.currentItem;
    addTrial(person, freq, channel, {
      db: dbValue,
      notHeard: Boolean(notHeard)
    });

    runner.queue.shift();
    saveState();
    renderPersonSidebar();

    const earPrefix = state.config.earMode === "separate" ? `${EAR_SHORT[channel]} · ` : "";
    if (notHeard) {
      setFeedback(
        `${earPrefix}${formatFreq(freq)}: Maximum level reached (${formatDb(dbValue)}) — recorded as not heard.`,
        "warn"
      );
    } else {
      setFeedback(
        `${earPrefix}${formatFreq(freq)}: Detected at ${formatDb(dbValue)}`,
        "ok"
      );
    }

    if (runner.queue.length === 0) {
      stopRunner();
      updateStageUI();
    } else {
      launchNextTrial();
    }
  }

  function handleUserHeard() {
    if (runner.phase === "waiting") {
      if (runner.delayTimer) {
        clearTimeout(runner.delayTimer);
        runner.delayTimer = null;
      }
      setFeedback("Clicked too early — the tone had not started yet. Restarting trial.", "warn");
      launchNextTrial();
      return;
    }

    if (runner.phase === "playing") {
      const capturedDb = audio.captureAndStop();
      if (capturedDb !== null) {
        recordTrialResult(capturedDb, false);
      }
    }
  }

  function handleSkipFrequency() {
    if ((runner.phase !== "preview" && runner.phase !== "waiting" && runner.phase !== "playing") || !runner.currentItem) return;
    const person = state.persons[state.activePersonIndex];
    if (!person) return;

    if (runner.delayTimer) {
      clearTimeout(runner.delayTimer);
      runner.delayTimer = null;
    }
    audio.stop();

    const { freq, channel } = runner.currentItem;
    markFreqSkipped(person, freq, channel);
    runner.queue = runner.queue.filter(
      (item) => !(item.freq === freq && item.channel === channel)
    );
    saveState();
    renderPersonSidebar();

    const earPrefix = state.config.earMode === "separate" ? `${EAR_SHORT[channel]} · ` : "";
    setFeedback(`${earPrefix}${formatFreq(freq)} skipped.`, "warn");

    if (runner.queue.length === 0) {
      stopRunner();
      updateStageUI();
    } else {
      launchNextTrial();
    }
  }

  els.btnStartResume.addEventListener("click", startOrResumeTest);
  els.btnHear.addEventListener("click", handleUserHeard);
  els.btnSkipFreq.addEventListener("click", handleSkipFrequency);

  els.btnPause.addEventListener("click", () => {
    stopRunner();
    runner.phase = "paused";
    setFeedback("Measurement paused.", "");
    updateStageUI();
  });

  els.btnRestartPerson.addEventListener("click", () => {
    const person = state.persons[state.activePersonIndex];
    if (!person) return;
    const scopeText = state.config.earMode === "separate" ? " (Left & Right)" : "";
    if (!confirm(`Clear all measurements for “${person.name}”${scopeText} and remeasure?`)) return;
    stopRunner();
    normalizePersonMeasurements(person);
    getActiveChannels().forEach((ch) => {
      person.measurements[ch] = {};
      person.skipped[ch] = {};
    });
    saveState();
    setFeedback("", "");
    renderPersonSidebar();
    updateStageUI();
  });

  els.btnNextPerson.addEventListener("click", () => {
    const nextIdx = findNextIncompletePersonIndex();
    if (nextIdx !== -1) {
      stopRunner();
      state.activePersonIndex = nextIdx;
      saveState();
      setFeedback("", "");
      renderPersonSidebar();
      updateStageUI();
    }
  });

  els.btnGoResults.addEventListener("click", () => switchView("results"));
  els.btnEmptyGoTest.addEventListener("click", () => switchView("test"));

  document.addEventListener("keydown", (ev) => {
    if (currentView !== "test") return;
    if (ev.code === "Space" || ev.key === " ") {
      if (runner.phase === "waiting" || runner.phase === "playing") {
        ev.preventDefault();
        handleUserHeard();
      }
    } else if (ev.key === "s" || ev.key === "S") {
      if (runner.phase === "preview" || runner.phase === "waiting" || runner.phase === "playing") {
        ev.preventDefault();
        handleSkipFrequency();
      }
    }
  });

  // ==================== RESULTS VIEW ====================
  let lastComparisonSvg = null;
  const hiddenPersonIds = new Set();

  function getSelectedPersons() {
    return state.persons.filter((p) => !hiddenPersonIds.has(p.id));
  }

  function renderPersonFilterChips() {
    if (!els.personFilterChips) return;
    els.personFilterChips.innerHTML = "";
    state.persons.forEach((person) => {
      const isSelected = !hiddenPersonIds.has(person.id);
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "person-filter-chip" + (isSelected ? " active" : "");
      chip.style.setProperty("--chip-color", person.color);
      chip.setAttribute("aria-pressed", String(isSelected));
      chip.innerHTML = `
        <span class="color-dot" style="background:${person.color}"></span>
        <span>${escapeHtml(person.name)}</span>
      `;
      chip.addEventListener("click", () => {
        if (hiddenPersonIds.has(person.id)) {
          hiddenPersonIds.delete(person.id);
        } else {
          hiddenPersonIds.add(person.id);
        }
        renderResultsView();
      });
      els.personFilterChips.appendChild(chip);
    });
  }

  function getVisibleResultsChannels() {
    if (state.config.earMode !== "separate") return ["both"];
    const filter = viewPrefs.resultsEarFilter || "all";
    if (filter === "left") return ["left"];
    if (filter === "right") return ["right"];
    return ["left", "right"];
  }

  function updateEarFilterChipsUI() {
    if (!els.btnEarFilterLeft || !els.btnEarFilterRight) return;
    const filter = viewPrefs.resultsEarFilter || "all";
    const leftOn = filter === "all" || filter === "left";
    const rightOn = filter === "all" || filter === "right";
    els.btnEarFilterLeft.classList.toggle("active", leftOn);
    els.btnEarFilterLeft.setAttribute("aria-pressed", String(leftOn));
    els.btnEarFilterRight.classList.toggle("active", rightOn);
    els.btnEarFilterRight.setAttribute("aria-pressed", String(rightOn));
  }

  function toggleEarFilterChip(ear) {
    const cur = viewPrefs.resultsEarFilter || "all";
    let leftOn = cur === "all" || cur === "left";
    let rightOn = cur === "all" || cur === "right";

    if (ear === "left") {
      // If Left is the only active ear, clicking it restores Both; otherwise toggle Left
      if (leftOn && !rightOn) {
        rightOn = true;
      } else {
        leftOn = !leftOn;
      }
    } else {
      if (rightOn && !leftOn) {
        leftOn = true;
      } else {
        rightOn = !rightOn;
      }
    }

    if (leftOn && rightOn) viewPrefs.resultsEarFilter = "all";
    else if (leftOn) viewPrefs.resultsEarFilter = "left";
    else viewPrefs.resultsEarFilter = "right";

    updateEarFilterChipsUI();
    saveStoredPrefs(state.config, viewPrefs, state.frequencies);
    renderResultsView();
  }

  function showTooltip(ev, label, color, freq, stats, trials) {
    const notHeardCount = (trials || []).filter((t) => typeof t === "object" && t.notHeard).length;
    const rawVals = stats.values.map((v) => formatDb(v)).join(" · ");

    els.tooltip.innerHTML = `
      <div class="tooltip-title">
        <span class="color-dot" style="background:${color}"></span>
        <span>${escapeHtml(label)} — ${formatFreq(freq)}</span>
      </div>
      <div class="tooltip-row"><span>Mean:</span><strong>${formatDb(stats.mean)}</strong></div>
      <div class="tooltip-row"><span>Median (Q2):</span><strong>${formatDb(stats.median)}</strong></div>
      <div class="tooltip-row"><span>Q1 – Q3 (IQR):</span><strong>${formatDb(stats.q1)} to ${formatDb(stats.q3)}</strong></div>
      <div class="tooltip-row"><span>Min – Max:</span><strong>${formatDb(stats.min)} to ${formatDb(stats.max)}</strong></div>
      <div class="tooltip-row"><span>Std. Dev.:</span><strong>± ${stats.std.toFixed(1)} dB</strong></div>
      ${notHeardCount > 0 ? `<div class="tooltip-row"><span>Not heard:</span><strong>${notHeardCount}×</strong></div>` : ""}
      <div class="tooltip-values">Trials (${stats.n}): ${rawVals}</div>
    `;

    els.tooltip.classList.remove("hidden");
    const pad = 14;
    const rect = els.tooltip.getBoundingClientRect();
    let left = ev.clientX + pad;
    let top = ev.clientY + pad;
    if (left + rect.width > window.innerWidth - 10) {
      left = ev.clientX - rect.width - pad;
    }
    if (top + rect.height > window.innerHeight - 10) {
      top = ev.clientY - rect.height - pad;
    }
    els.tooltip.style.left = Math.max(8, left) + "px";
    els.tooltip.style.top = Math.max(8, top) + "px";
  }

  function formatSignedDb(val) {
    const sign = val > 0.05 ? "+" : "";
    return `${sign}${val.toFixed(1)} dB`;
  }

  function showDiffTooltip(ev, label, color, freq, diff) {
    els.tooltip.innerHTML = `
      <div class="tooltip-title">
        <span class="color-dot" style="background:${color}"></span>
        <span>${escapeHtml(label)} (R − L) — ${formatFreq(freq)}</span>
      </div>
      <div class="tooltip-row"><span>Δ (R−L) Mean:</span><strong>${formatSignedDb(diff.diffMean)}</strong></div>
      <div class="tooltip-row"><span>Δ (R−L) Median:</span><strong>${formatSignedDb(diff.diffMedian)}</strong></div>
      <div class="tooltip-row"><span>Right Mean / Med:</span><strong>${formatDb(diff.rightMean)} / ${formatDb(diff.rightMedian)}</strong></div>
      <div class="tooltip-row"><span>Left Mean / Med:</span><strong>${formatDb(diff.leftMean)} / ${formatDb(diff.leftMedian)}</strong></div>
    `;

    els.tooltip.classList.remove("hidden");
    const pad = 14;
    const rect = els.tooltip.getBoundingClientRect();
    let left = ev.clientX + pad;
    let top = ev.clientY + pad;
    if (left + rect.width > window.innerWidth - 10) {
      left = ev.clientX - rect.width - pad;
    }
    if (top + rect.height > window.innerHeight - 10) {
      top = ev.clientY - rect.height - pad;
    }
    els.tooltip.style.left = Math.max(8, left) + "px";
    els.tooltip.style.top = Math.max(8, top) + "px";
  }

  function hideTooltip() {
    els.tooltip.classList.add("hidden");
  }

  function computePersonLrDiff(person, freq) {
    const leftTrials = getTrials(person, freq, "left");
    const rightTrials = getTrials(person, freq, "right");
    const leftStats = computeStats(leftTrials.map((t) => (typeof t === "number" ? t : t.db)));
    const rightStats = computeStats(rightTrials.map((t) => (typeof t === "number" ? t : t.db)));
    if (!leftStats || !rightStats) return null;
    return {
      diffMean: rightStats.mean - leftStats.mean,
      diffMedian: rightStats.median - leftStats.median,
      leftMean: leftStats.mean,
      rightMean: rightStats.mean,
      leftMedian: leftStats.median,
      rightMedian: rightStats.median
    };
  }

  function renderResultsView() {
    const isSeparate = state.config.earMode === "separate";
    els.resultsEarFilterWrap.classList.toggle("hidden", !isSeparate);
    els.wrapToggleLrDiff.classList.toggle("hidden", !isSeparate);

    const hasData = hasAnyMeasurements();
    els.resultsEmpty.classList.toggle("hidden", hasData);
    els.resultsContent.classList.toggle("hidden", !hasData);
    if (!hasData) return;

    const invertY = els.toggleAudiogramAxis.checked;
    const showBoxplots = els.toggleShowBoxplots.checked;
    const showMeans = els.toggleShowMeans.checked;
    const showPoints = els.toggleShowPoints.checked;
    const showBands = els.toggleComparisonBands.checked;
    const showLrDiff = isSeparate && els.toggleShowLrDiff.checked;
    const visibleChannels = getVisibleResultsChannels();
    const selectedPersons = getSelectedPersons();

    renderSummaryCards();
    renderPersonFilterChips();

    // Build series list for the unified interactive chart (always keep each person's color)
    const chartSeries = [];
    selectedPersons.forEach((person) => {
      visibleChannels.forEach((ch) => {
        const suffix = isSeparate ? ` (${EAR_SHORT[ch]})` : "";
        chartSeries.push({
          label: person.name + suffix,
          color: person.color,
          dashed: isSeparate && ch === "right",
          getTrials: (freq) => getTrials(person, freq, ch)
        });
      });
    });

    const diffSeriesList = showLrDiff
      ? selectedPersons.map((person) => ({
          label: person.name,
          color: person.color,
          getDiff: (freq) => computePersonLrDiff(person, freq)
        }))
      : [];

    // Legend for unified chart (shows dashed vs solid when L & R or Diff are active)
    els.comparisonLegend.innerHTML = "";
    if (isSeparate && chartSeries.length > 0 && (showBoxplots || showMeans || showPoints || showBands)) {
      chartSeries.forEach((s) => {
        const item = document.createElement("span");
        item.className = "legend-item";
        item.innerHTML = s.dashed
          ? `<span class="legend-swatch dashed" style="color:${s.color}"></span>${escapeHtml(s.label)}`
          : `<span class="legend-swatch" style="background:${s.color}"></span>${escapeHtml(s.label)}`;
        els.comparisonLegend.appendChild(item);
      });
    }
    if (showLrDiff && diffSeriesList.length > 0) {
      const diffNote = document.createElement("span");
      diffNote.className = "legend-item";
      diffNote.innerHTML = `<span class="legend-swatch" style="background:#fbbf24;"></span>Δ (R − L) Mean (right axis)`;
      els.comparisonLegend.appendChild(diffNote);
    }

    lastComparisonSvg = renderUnifiedChart(
      els.comparisonChartContainer,
      chartSeries,
      state.frequencies,
      {
        invertY,
        showBoxplots,
        showMeans,
        showPoints,
        showBands,
        showLrDiff,
        diffSeriesList,
        onHover: showTooltip,
        onHoverDiff: showDiffTooltip,
        onLeave: hideTooltip
      }
    );

    renderDataTable(selectedPersons, visibleChannels);
  }

  function computeChannelOverallMean(person, channel) {
    const means = [];
    state.frequencies.forEach((freq) => {
      const trials = getTrials(person, freq, channel);
      if (!trials.length) return;
      const stats = computeStats(trials.map((t) => (typeof t === "number" ? t : t.db)));
      if (stats) means.push(stats.mean);
    });
    return means.length ? means.reduce((a, b) => a + b, 0) / means.length : null;
  }

  function renderSummaryCards() {
    els.summaryCards.innerHTML = "";
    const target = getTotalTrialsTarget();
    const isSeparate = state.config.earMode === "separate";
    const channels = getActiveChannels();

    state.persons.forEach((person) => {
      const allMeans = [];
      let bestFreq = null;
      let bestDb = Infinity;
      let highestHeardFreq = null;

      channels.forEach((ch) => {
        state.frequencies.forEach((freq) => {
          const trials = getTrials(person, freq, ch);
          if (!trials.length) return;
          const stats = computeStats(trials.map((t) => (typeof t === "number" ? t : t.db)));
          if (!stats) return;
          allMeans.push(stats.mean);
          if (stats.mean < bestDb) {
            bestDb = stats.mean;
            bestFreq = freq;
          }
          if (trials.some((t) => !(typeof t === "object" && t.notHeard))) {
            if (!highestHeardFreq || freq > highestHeardFreq) highestHeardFreq = freq;
          }
        });
      });

      const overallMean = allMeans.length
        ? allMeans.reduce((a, b) => a + b, 0) / allMeans.length
        : null;
      const done = getPersonCompletedCount(person);

      let lrLine = "";
      if (isSeparate) {
        const leftMean = computeChannelOverallMean(person, "left");
        const rightMean = computeChannelOverallMean(person, "right");
        lrLine = `<span>Left: <strong>${leftMean !== null ? formatDb(leftMean) : "—"}</strong> · Right: <strong>${rightMean !== null ? formatDb(rightMean) : "—"}</strong></span>`;
      }

      const card = document.createElement("div");
      card.className = "summary-card";
      card.style.borderTopColor = person.color;

      card.innerHTML = `
        <div class="summary-card-head">
          <div class="summary-card-name">
            <span class="color-dot" style="background:${person.color}"></span>
            ${escapeHtml(person.name)}
          </div>
          <span class="muted">${done}/${target}</span>
        </div>
        <div class="summary-kpi">${overallMean !== null ? formatDb(overallMean) : "—"}</div>
        <div class="summary-meta">
          <span>Avg. threshold across all frequencies</span>
          ${lrLine}
          <span>Most sensitive frequency: <strong>${bestFreq ? formatFreq(bestFreq) + " (" + formatDb(bestDb) + ")" : "—"}</strong></span>
          <span>Highest heard frequency: <strong>${highestHeardFreq ? formatFreq(highestHeardFreq) : "—"}</strong></span>
        </div>
      `;
      els.summaryCards.appendChild(card);
    });
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || "#4f8cff").replace("#", "");
    const full = clean.length === 3
      ? clean.split("").map((c) => c + c).join("")
      : clean.padEnd(6, "0");
    const r = parseInt(full.slice(0, 2), 16) || 79;
    const g = parseInt(full.slice(2, 4), 16) || 140;
    const b = parseInt(full.slice(4, 6), 16) || 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function renderDataTable(personsList, visibleChannels) {
    const isSeparate = state.config.earMode === "separate";
    const rows = [];
    const sortedFreqs = [...state.frequencies].sort((a, b) => a - b);

    personsList.forEach((person) => {
      let personRowIdx = 0;
      sortedFreqs.forEach((freq) => {
        const freqRows = [];
        visibleChannels.forEach((ch) => {
          const trials = getTrials(person, freq, ch);
          const vals = trials.map((t) => (typeof t === "number" ? t : t.db));
          const stats = computeStats(vals);
          if (stats) {
            freqRows.push({ person, channel: ch, freq, stats, skipped: false, rowIdx: personRowIdx++ });
          } else if (isFreqSkipped(person, freq, ch)) {
            freqRows.push({ person, channel: ch, freq, stats: null, skipped: true, rowIdx: personRowIdx++ });
          }
        });

        const diff = isSeparate ? computePersonLrDiff(person, freq) : null;
        freqRows.forEach((r, idx) => {
          r.diff = diff;
          r.isFirstInFreqGroup = idx === 0;
          r.freqGroupSize = freqRows.length;
          rows.push(r);
        });
      });
    });

    if (!rows.length) {
      els.resultsTableContainer.innerHTML = "<p class='hint'>No data.</p>";
      return;
    }

    const diffHeaders = isSeparate
      ? `<th>Δ (R−L) Mean</th><th>Δ (R−L) Median</th>`
      : "";

    const html = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Person</th>
            <th>Ear</th>
            <th>Frequency</th>
            <th>Trials (n)</th>
            <th>Mean</th>
            <th>Median</th>
            <th>Q1 – Q3</th>
            <th>Min – Max</th>
            <th>Std. Dev.</th>
            ${diffHeaders}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(({ person, channel, freq, stats, rowIdx, diff, isFirstInFreqGroup, freqGroupSize }) => {
              const bg = hexToRgba(person.color, rowIdx % 2 === 0 ? 0.06 : 0.14);
              const firstCellStyle = `border-left: 3px solid ${person.color};`;

              let diffCells = "";
              if (isSeparate && isFirstInFreqGroup) {
                const spanAttr = freqGroupSize > 1 ? ` rowspan="${freqGroupSize}"` : "";
                if (diff) {
                  const meanWarn = Math.abs(diff.diffMean) >= 5 ? " diff-cell-warn" : "";
                  const medWarn = Math.abs(diff.diffMedian) >= 5 ? " diff-cell-warn" : "";
                  diffCells = `
                    <td class="diff-cell${meanWarn}"${spanAttr}>${formatSignedDb(diff.diffMean)}</td>
                    <td class="diff-cell${medWarn}"${spanAttr}>${formatSignedDb(diff.diffMedian)}</td>`;
                } else {
                  diffCells = `
                    <td class="diff-cell muted"${spanAttr}>—</td>
                    <td class="diff-cell muted"${spanAttr}>—</td>`;
                }
              }

              return stats
                ? `
            <tr style="background:${bg};">
              <td style="${firstCellStyle}">
                <span class="color-dot" style="background:${person.color};margin-right:6px;vertical-align:middle;"></span>
                ${escapeHtml(person.name)}
              </td>
              <td>${EAR_SHORT[channel]}</td>
              <td>${formatFreq(freq)}</td>
              <td>${stats.n}</td>
              <td><strong>${formatDb(stats.mean)}</strong></td>
              <td>${formatDb(stats.median)}</td>
              <td>${formatDb(stats.q1)} to ${formatDb(stats.q3)}</td>
              <td>${formatDb(stats.min)} to ${formatDb(stats.max)}</td>
              <td>± ${stats.std.toFixed(1)} dB</td>
              ${diffCells}
            </tr>`
                : `
            <tr style="background:${bg};">
              <td style="${firstCellStyle}">
                <span class="color-dot" style="background:${person.color};margin-right:6px;vertical-align:middle;"></span>
                ${escapeHtml(person.name)}
              </td>
              <td>${EAR_SHORT[channel]}</td>
              <td>${formatFreq(freq)}</td>
              <td colspan="6" class="muted">Skipped</td>
              ${diffCells}
            </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    `;
    els.resultsTableContainer.innerHTML = html;
  }

  function syncViewPrefsFromControls() {
    viewPrefs = {
      audiogramAxis: els.toggleAudiogramAxis.checked,
      showBoxplots: els.toggleShowBoxplots.checked,
      showMeans: els.toggleShowMeans.checked,
      showPoints: els.toggleShowPoints.checked,
      comparisonBands: els.toggleComparisonBands.checked,
      showLrDiff: els.toggleShowLrDiff.checked,
      resultsEarFilter: viewPrefs.resultsEarFilter || "all",
      version: 2
    };
    saveStoredPrefs(state.config, viewPrefs, state.frequencies);
  }

  function applyViewPrefsToControls() {
    els.toggleAudiogramAxis.checked = Boolean(viewPrefs.audiogramAxis);
    els.toggleShowBoxplots.checked = viewPrefs.showBoxplots !== false;
    els.toggleShowMeans.checked = viewPrefs.showMeans !== false;
    els.toggleShowPoints.checked = viewPrefs.showPoints !== false;
    els.toggleComparisonBands.checked = Boolean(viewPrefs.comparisonBands);
    els.toggleShowLrDiff.checked = Boolean(viewPrefs.showLrDiff);
    updateEarFilterChipsUI();
  }

  [
    els.toggleShowBoxplots,
    els.toggleShowMeans,
    els.toggleAudiogramAxis,
    els.toggleShowPoints,
    els.toggleComparisonBands,
    els.toggleShowLrDiff
  ].forEach((elControl) => {
    elControl.addEventListener("change", () => {
      syncViewPrefsFromControls();
      renderResultsView();
    });
  });

  els.btnEarFilterLeft.addEventListener("click", () => toggleEarFilterChip("left"));
  els.btnEarFilterRight.addEventListener("click", () => toggleEarFilterChip("right"));

  els.btnSelectAllPersons.addEventListener("click", () => {
    hiddenPersonIds.clear();
    renderResultsView();
  });

  els.btnSelectNonePersons.addEventListener("click", () => {
    state.persons.forEach((p) => hiddenPersonIds.add(p.id));
    renderResultsView();
  });

  els.btnDownloadComparisonSvg.addEventListener("click", () => {
    downloadSvg(lastComparisonSvg, "hearing_comparison_chart.svg");
  });

  // ==================== EXPORT / IMPORT ====================
  els.btnExportJson.addEventListener("click", () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      ...state
    };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      "hearing_comparison_data.json",
      "application/json"
    );
  });

  els.btnExportCsv.addEventListener("click", () => {
    const header = ["Person", "Ear", "Frequency_Hz", "Trial_No", "Threshold_dBFS", "Not_Heard", "Mean_dBFS"];
    const lines = [header.join(",")];
    const channels = getActiveChannels();

    state.persons.forEach((person) => {
      channels.forEach((ch) => {
        state.frequencies.forEach((freq) => {
          const trials = getTrials(person, freq, ch);
          const vals = trials.map((t) => (typeof t === "number" ? t : t.db));
          const stats = computeStats(vals);
          const meanStr = stats ? stats.mean.toFixed(2) : "";
          trials.forEach((t, idx) => {
            const db = typeof t === "number" ? t : t.db;
            const nh = typeof t === "object" && t.notHeard ? "yes" : "no";
            lines.push([
              `"${person.name.replace(/"/g, '""')}"`,
              EAR_SHORT[ch],
              freq,
              idx + 1,
              db.toFixed(1),
              nh,
              meanStr
            ].join(","));
          });
        });
      });
    });

    downloadBlob("\uFEFF" + lines.join("\n"), "hearing_comparison_data.csv", "text/csv;charset=utf-8");
  });

  els.btnImportJson.addEventListener("click", () => els.fileImportJson.click());
  els.fileImportJson.addEventListener("change", (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed.config || !Array.isArray(parsed.persons) || !Array.isArray(parsed.frequencies)) {
          throw new Error("Invalid file format.");
        }
        if (parsed.config.earMode !== "separate") {
          parsed.config.earMode = "both";
        }
        parsed.persons.forEach(normalizePersonMeasurements);
        state = {
          config: parsed.config,
          frequencies: parsed.frequencies,
          persons: parsed.persons,
          activePersonIndex: 0
        };
        saveState();
        switchView("results");
      } catch (err) {
        alert("Import failed: " + err.message);
      } finally {
        els.fileImportJson.value = "";
      }
    };
    reader.readAsText(file);
  });

  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ==================== INIT ====================
  applyViewPrefsToControls();
  saveStoredPrefs(state.config, viewPrefs, state.frequencies);
  renderSetup();
})();
