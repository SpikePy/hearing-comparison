/**
 * Main application controller for Hörvergleich (Multi-Person Hearing Comparison).
 * Handles configuration, test execution, LocalStorage persistence, import/export, and results rendering.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "hoervergleich_state_v1";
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

  const audio = new window.HearingAudio.HearingAudioEngine();
  const { computeStats, formatFreq, formatDb, renderPersonBoxplot, renderComparisonChart, downloadSvg } =
    window.HearingCharts;

  // ==================== STATE ====================
  function createDefaultState() {
    const config = {
      personCount: 2,
      freqCount: 8,
      trialsPerFreq: 5,
      minFreq: 100,
      maxFreq: 16000,
      rampSpeed: 6,
      orderMode: "shuffled"
    };
    const frequencies = generateFrequencies(config.minFreq, config.maxFreq, config.freqCount);
    const persons = [
      createPerson(0, "Person 1"),
      createPerson(1, "Person 2")
    ];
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
      measurements: {} // { "100": [{ db: -45.2, notHeard: false }, ...] }
    };
  }

  /**
   * Generate `count` logarithmically spaced frequencies between `minHz` and `maxHz`.
   */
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
      // Round nicely for human-readable audiometry frequencies
      let rounded;
      if (raw < 100) rounded = Math.round(raw / 5) * 5;
      else if (raw < 1000) rounded = Math.round(raw / 10) * 10;
      else if (raw < 5000) rounded = Math.round(raw / 50) * 50;
      else rounded = Math.round(raw / 100) * 100;
      freqs.push(rounded);
    }

    // Ensure strictly unique & sorted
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

  // Runtime test runner state (not persisted)
  const runner = {
    phase: "idle", // "idle" | "waiting" | "playing" | "paused" | "done"
    queue: [],     // array of frequency numbers remaining for active person
    currentFreq: null,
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
    freqCount: document.getElementById("input-freq-count"),
    trialsPerFreq: document.getElementById("input-trials-per-freq"),
    minFreq: document.getElementById("input-min-freq"),
    maxFreq: document.getElementById("input-max-freq"),
    rampSpeed: document.getElementById("input-ramp-speed"),
    orderMode: document.getElementById("input-order-mode"),
    previewFreqTotal: document.getElementById("preview-freq-total"),
    previewDurationEst: document.getElementById("preview-duration-est"),
    freqChips: document.getElementById("freq-chips"),
    btnCalibration: document.getElementById("btn-calibration"),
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
    stageFreqLabel: document.getElementById("stage-freq-label"),
    stageTrialLabel: document.getElementById("stage-trial-label"),
    soundVisualizer: document.getElementById("sound-visualizer"),
    stageInstruction: document.getElementById("stage-instruction"),
    stageFeedback: document.getElementById("stage-feedback"),
    btnStartResume: document.getElementById("btn-start-resume"),
    btnHear: document.getElementById("btn-hear"),
    btnPause: document.getElementById("btn-pause"),
    btnNextPerson: document.getElementById("btn-next-person"),

    // Results
    toggleAudiogramAxis: document.getElementById("toggle-audiogram-axis"),
    toggleShowPoints: document.getElementById("toggle-show-points"),
    toggleComparisonBands: document.getElementById("toggle-comparison-bands"),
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
    personChartsGrid: document.getElementById("person-charts-grid"),
    resultsTableContainer: document.getElementById("results-table-container"),
    tooltip: document.getElementById("chart-tooltip")
  };

  // ==================== NAVIGATION ====================
  let currentView = "setup";

  function switchView(viewName) {
    if (currentView === "test" && viewName !== "test") {
      stopRunner();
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
    return state.frequencies.length * state.config.trialsPerFreq;
  }

  function getPersonCompletedCount(person) {
    let count = 0;
    state.frequencies.forEach((freq) => {
      const arr = (person.measurements && person.measurements[String(freq)]) || [];
      count += Math.min(arr.length, state.config.trialsPerFreq);
    });
    return count;
  }

  function hasAnyMeasurements() {
    return state.persons.some((p) =>
      state.frequencies.some((f) => p.measurements && p.measurements[String(f)] && p.measurements[String(f)].length > 0)
    );
  }

  // ==================== SETUP VIEW ====================
  function syncConfigFromInputs() {
    const personCount = Math.max(1, Math.min(10, parseInt(els.personCount.value, 10) || 1));
    const freqCount = Math.max(2, Math.min(20, parseInt(els.freqCount.value, 10) || 8));
    const trialsPerFreq = Math.max(1, Math.min(15, parseInt(els.trialsPerFreq.value, 10) || 5));
    const minFreq = Math.max(20, Math.min(2000, parseInt(els.minFreq.value, 10) || 100));
    const maxFreq = Math.max(minFreq + 100, Math.min(20000, parseInt(els.maxFreq.value, 10) || 16000));
    const rampSpeed = Number(els.rampSpeed.value) || 6;
    const orderMode = els.orderMode.value === "ascending" ? "ascending" : "shuffled";

    state.config = {
      personCount,
      freqCount,
      trialsPerFreq,
      minFreq,
      maxFreq,
      rampSpeed,
      orderMode
    };
    state.frequencies = generateFrequencies(minFreq, maxFreq, freqCount);

    // Resize persons array while keeping existing names/data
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
    renderSetupListsAndPreview();
  }

  function renderSetup() {
    els.personCount.value = state.config.personCount;
    els.freqCount.value = state.config.freqCount;
    els.trialsPerFreq.value = state.config.trialsPerFreq;
    els.minFreq.value = state.config.minFreq;
    els.maxFreq.value = state.config.maxFreq;
    els.rampSpeed.value = String(state.config.rampSpeed);
    els.orderMode.value = state.config.orderMode;
    renderSetupListsAndPreview();
  }

  function renderSetupListsAndPreview() {
    // Person rows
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
      input.setAttribute("aria-label", `Name für Person ${idx + 1}`);
      input.addEventListener("input", () => {
        person.name = input.value.trim() || `Person ${idx + 1}`;
        saveState();
      });

      const badge = document.createElement("span");
      badge.className = "person-status-badge" + (done >= target && target > 0 ? " done" : "");
      badge.textContent = `${done}/${target} Messungen`;

      row.append(dot, input, badge);
      els.personList.appendChild(row);
    });

    // Frequency chips
    els.previewFreqTotal.textContent = String(state.frequencies.length);
    els.freqChips.innerHTML = "";
    state.frequencies.forEach((freq) => {
      const chip = document.createElement("span");
      chip.className = "freq-chip";
      chip.textContent = formatFreq(freq);
      els.freqChips.appendChild(chip);
    });

    // Rough duration estimate per person (~6.5s average per trial at 6 dB/s)
    const avgSecPerTrial = 1.2 + (32 / state.config.rampSpeed);
    const totalSec = Math.round(target * avgSecPerTrial);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    els.previewDurationEst.textContent =
      `ca. ${mins > 0 ? mins + " Min. " : ""}${secs} Sek. pro Person (${target} Messungen)`;
  }

  [
    els.personCount,
    els.freqCount,
    els.trialsPerFreq,
    els.minFreq,
    els.maxFreq,
    els.rampSpeed,
    els.orderMode
  ].forEach((input) => {
    input.addEventListener("change", syncConfigFromInputs);
  });

  els.btnCalibration.addEventListener("click", () => {
    els.btnCalibration.disabled = true;
    els.btnCalibration.textContent = "Testton läuft (1000 Hz)...";
    try {
      audio.playCalibrationTone(() => {
        els.btnCalibration.disabled = false;
        els.btnCalibration.textContent = "Testton (1000 Hz) abspielen";
      });
    } catch (err) {
      alert(err.message);
      els.btnCalibration.disabled = false;
      els.btnCalibration.textContent = "Testton (1000 Hz) abspielen";
    }
  });

  els.btnStartSession.addEventListener("click", () => {
    syncConfigFromInputs();
    switchView("test");
  });

  els.btnResetAll.addEventListener("click", () => {
    if (!confirm("Wirklich alle Personen, Einstellungen und Messdaten zurücksetzen?")) return;
    stopRunner();
    state = createDefaultState();
    saveState();
    renderSetup();
  });

  // ==================== DEMO DATA ====================
  function loadDemoData() {
    stopRunner();
    const config = {
      personCount: 3,
      freqCount: 8,
      trialsPerFreq: 5,
      minFreq: 100,
      maxFreq: 16000,
      rampSpeed: 6,
      orderMode: "shuffled"
    };
    const freqs = generateFrequencies(config.minFreq, config.maxFreq, config.freqCount);

    // Realistic audiometry-inspired profiles (relative dBFS thresholds)
    const profiles = [
      {
        name: "Anna (24 J.)",
        color: PALETTE[0],
        // Very sensitive across the spectrum, slight roll-off at 16 kHz
        curve: [-47, -53, -58, -61, -60, -56, -50, -39],
        spread: 2.8
      },
      {
        name: "Lukas (38 J.)",
        color: PALETTE[1],
        // Good mids, moderate high-frequency decline
        curve: [-44, -50, -55, -57, -54, -47, -37, -23],
        spread: 3.4
      },
      {
        name: "Martin (56 J.)",
        color: PALETTE[2],
        // Classic presbycusis: normal lows, noticeable high-frequency loss
        curve: [-42, -48, -51, -52, -46, -36, -24, -10],
        spread: 4.0
      }
    ];

    // Deterministic pseudo-random offsets so demo boxplots look natural and consistent
    const offsets = [-1.15, -0.45, 0.05, 0.55, 1.05];

    const persons = profiles.map((prof, idx) => {
      const p = createPerson(idx, prof.name);
      p.color = prof.color;
      freqs.forEach((f, fIdx) => {
        const base = prof.curve[fIdx] ?? -45;
        p.measurements[String(f)] = offsets.map((off, tIdx) => {
          const jitter = Math.sin((idx + 1) * 7 + (fIdx + 1) * 13 + tIdx * 5) * 0.9;
          const db = Math.max(-74, Math.min(-3, Math.round((base + off * prof.spread + jitter) * 10) / 10));
          return { db, notHeard: false };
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
    state.frequencies.forEach((freq) => {
      const existing = (person.measurements && person.measurements[String(freq)]) || [];
      const missing = Math.max(0, state.config.trialsPerFreq - existing.length);
      for (let i = 0; i < missing; i++) {
        remaining.push(freq);
      }
    });

    if (state.config.orderMode === "shuffled") {
      // Fisher-Yates shuffle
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
    runner.currentFreq = null;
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
      meta.textContent = done >= target ? "Fertig ✓" : `${done}/${target}`;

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

  function updateStageUI() {
    const person = state.persons[state.activePersonIndex];
    if (!person) return;

    const target = getTotalTrialsTarget();
    const done = getPersonCompletedCount(person);
    const pct = target > 0 ? Math.min(100, (done / target) * 100) : 0;

    els.stagePersonDot.style.background = person.color;
    els.stagePersonName.textContent = person.name;
    els.stageProgressText.textContent = `${done} / ${target} Messungen`;
    els.stageProgressBar.style.width = pct.toFixed(1) + "%";

    els.soundVisualizer.classList.remove("waiting", "playing");

    if (done >= target && target > 0) {
      runner.phase = "done";
      els.stageFreqLabel.textContent = "Abgeschlossen";
      els.stageTrialLabel.textContent = `${target} / ${target}`;
      els.stageInstruction.innerHTML =
        `Alle Messungen für <strong>${escapeHtml(person.name)}</strong> sind abgeschlossen! ` +
        `Übergib den Kopfhörer an die nächste Person (Systemlautstärke nicht verändern) oder öffne die Auswertung.`;
      els.btnStartResume.classList.add("hidden");
      els.btnHear.classList.add("hidden");
      els.btnPause.classList.add("hidden");

      const nextIncomplete = findNextIncompletePersonIndex();
      els.btnNextPerson.classList.toggle("hidden", nextIncomplete === -1);
      return;
    }

    els.btnNextPerson.classList.add("hidden");

    if (runner.phase === "idle" || runner.phase === "paused") {
      els.stageFreqLabel.textContent = runner.phase === "paused" ? "Pausiert" : "Bereit";
      els.stageTrialLabel.textContent = `${done} / ${target}`;
      els.stageInstruction.innerHTML =
        `Klicke auf <strong>„${done > 0 ? "Fortsetzen" : "Messung starten"}“</strong>. ` +
        `Jeder Ton startet sehr leise und wird langsam lauter. Klicke sofort oder drücke die <strong>Leertaste</strong>, sobald du ihn wahrnimmst.`;
      els.btnStartResume.textContent = done > 0 ? "Messung fortsetzen" : "Messung starten";
      els.btnStartResume.classList.remove("hidden");
      els.btnHear.classList.add("hidden");
      els.btnPause.classList.add("hidden");
    } else if (runner.phase === "waiting" || runner.phase === "playing") {
      const freqKey = String(runner.currentFreq);
      const completedForFreq = ((person.measurements && person.measurements[freqKey]) || []).length;
      els.stageFreqLabel.textContent = formatFreq(runner.currentFreq);
      els.stageTrialLabel.textContent = `Messung ${completedForFreq + 1} von ${state.config.trialsPerFreq}`;
      els.stageInstruction.textContent =
        runner.phase === "waiting"
          ? "Gleich startet der nächste Ton – höre genau hin..."
          : "Ton läuft und wird langsam lauter – klicke sofort, sobald du ihn hörst!";

      els.soundVisualizer.classList.add(runner.phase === "waiting" ? "waiting" : "playing");
      els.btnStartResume.classList.add("hidden");
      els.btnHear.classList.remove("hidden");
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

  function launchNextTrial() {
    if (!runner.queue.length) {
      stopRunner();
      setFeedback("Alle Messungen für diese Person abgeschlossen!", "ok");
      renderPersonSidebar();
      updateStageUI();
      return;
    }

    runner.currentFreq = runner.queue[0];
    runner.phase = "waiting";
    updateStageUI();

    // Random pre-delay (700ms - 1700ms) so participants react to sound, not rhythm
    const delayMs = 700 + Math.floor(Math.random() * 1000);
    runner.delayTimer = setTimeout(() => {
      runner.delayTimer = null;
      if (runner.phase !== "waiting") return;

      runner.phase = "playing";
      updateStageUI();

      audio.startRamp(runner.currentFreq, state.config.rampSpeed, (maxDb) => {
        // Reached max volume without user clicking
        recordTrialResult(maxDb, true);
      });
    }, delayMs);
  }

  function recordTrialResult(dbValue, notHeard) {
    const person = state.persons[state.activePersonIndex];
    if (!person || runner.currentFreq === null) return;

    const freqKey = String(runner.currentFreq);
    if (!person.measurements) person.measurements = {};
    if (!Array.isArray(person.measurements[freqKey])) person.measurements[freqKey] = [];

    person.measurements[freqKey].push({
      db: dbValue,
      notHeard: Boolean(notHeard)
    });

    runner.queue.shift();
    saveState();
    renderPersonSidebar();

    if (notHeard) {
      setFeedback(
        `${formatFreq(runner.currentFreq)}: Maximalpegel erreicht (${formatDb(dbValue)}) – als nicht gehört gewertet.`,
        "warn"
      );
    } else {
      setFeedback(
        `${formatFreq(runner.currentFreq)}: Erkannt bei ${formatDb(dbValue)}`,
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
      // Clicked before the tone even started -> restart this trial cleanly
      if (runner.delayTimer) {
        clearTimeout(runner.delayTimer);
        runner.delayTimer = null;
      }
      setFeedback("Zu früh geklickt – der Ton hatte noch nicht begonnen. Versuch startet neu.", "warn");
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

  els.btnStartResume.addEventListener("click", startOrResumeTest);
  els.btnHear.addEventListener("click", handleUserHeard);

  els.btnPause.addEventListener("click", () => {
    stopRunner();
    runner.phase = "paused";
    setFeedback("Messung pausiert.", "");
    updateStageUI();
  });

  els.btnRestartPerson.addEventListener("click", () => {
    const person = state.persons[state.activePersonIndex];
    if (!person) return;
    if (!confirm(`Alle Messwerte von „${person.name}“ löschen und neu messen?`)) return;
    stopRunner();
    person.measurements = {};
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

  // Spacebar shortcut during active test
  document.addEventListener("keydown", (ev) => {
    if (currentView !== "test") return;
    if (ev.code === "Space" || ev.key === " ") {
      if (runner.phase === "waiting" || runner.phase === "playing") {
        ev.preventDefault();
        handleUserHeard();
      }
    }
  });

  // ==================== RESULTS VIEW ====================
  let lastComparisonSvg = null;

  function showTooltip(ev, person, freq, stats, trials) {
    const notHeardCount = (trials || []).filter((t) => typeof t === "object" && t.notHeard).length;
    const rawVals = stats.values.map((v) => formatDb(v)).join(" · ");

    els.tooltip.innerHTML = `
      <div class="tooltip-title">
        <span class="color-dot" style="background:${person.color}"></span>
        <span>${escapeHtml(person.name)} — ${formatFreq(freq)}</span>
      </div>
      <div class="tooltip-row"><span>Mittelwert:</span><strong>${formatDb(stats.mean)}</strong></div>
      <div class="tooltip-row"><span>Median (Q2):</span><strong>${formatDb(stats.median)}</strong></div>
      <div class="tooltip-row"><span>Q1 – Q3 (IQR):</span><strong>${formatDb(stats.q1)} bis ${formatDb(stats.q3)}</strong></div>
      <div class="tooltip-row"><span>Min – Max:</span><strong>${formatDb(stats.min)} bis ${formatDb(stats.max)}</strong></div>
      <div class="tooltip-row"><span>Std.-Abw.:</span><strong>± ${stats.std.toFixed(1).replace(".", ",")} dB</strong></div>
      ${notHeardCount > 0 ? `<div class="tooltip-row"><span>Nicht gehört:</span><strong>${notHeardCount}×</strong></div>` : ""}
      <div class="tooltip-values">Messungen (${stats.n}): ${rawVals}</div>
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

  function renderResultsView() {
    const hasData = hasAnyMeasurements();
    els.resultsEmpty.classList.toggle("hidden", hasData);
    els.resultsContent.classList.toggle("hidden", !hasData);
    if (!hasData) return;

    const invertY = els.toggleAudiogramAxis.checked;
    const showPoints = els.toggleShowPoints.checked;
    const showBands = els.toggleComparisonBands.checked;

    renderSummaryCards();

    // Legend for comparison chart
    els.comparisonLegend.innerHTML = "";
    state.persons.forEach((p) => {
      const item = document.createElement("span");
      item.className = "legend-item";
      item.innerHTML = `<span class="legend-swatch" style="background:${p.color}"></span>${escapeHtml(p.name)}`;
      els.comparisonLegend.appendChild(item);
    });

    // Combined comparison chart
    lastComparisonSvg = renderComparisonChart(
      els.comparisonChartContainer,
      state.persons,
      state.frequencies,
      {
        invertY,
        showBands,
        onHover: showTooltip,
        onLeave: hideTooltip
      }
    );

    // Individual Boxplot + Mean-line chart per person
    els.personChartsGrid.innerHTML = "";
    state.persons.forEach((person) => {
      const card = document.createElement("div");
      card.className = "card";

      const header = document.createElement("div");
      header.className = "chart-card-header";

      const titleWrap = document.createElement("div");
      const done = getPersonCompletedCount(person);
      const target = getTotalTrialsTarget();
      titleWrap.innerHTML = `
        <h3 style="display:flex;align-items:center;gap:8px;">
          <span class="color-dot" style="background:${person.color}"></span>
          ${escapeHtml(person.name)}
        </h3>
        <p class="hint">Boxplot pro Frequenz mit verbundenem Mittelwert-Verlauf (${done}/${target} Messungen)</p>
      `;

      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      dlBtn.className = "btn btn-ghost btn-sm";
      dlBtn.textContent = "SVG speichern";

      header.append(titleWrap, dlBtn);

      const container = document.createElement("div");
      container.className = "chart-container";

      card.append(header, container);
      els.personChartsGrid.appendChild(card);

      const svg = renderPersonBoxplot(container, person, state.frequencies, {
        invertY,
        showPoints,
        onHover: showTooltip,
        onLeave: hideTooltip
      });

      dlBtn.addEventListener("click", () => {
        const slug = person.name.toLowerCase().replace(/[^a-z0-9]+/gi, "_");
        downloadSvg(svg, `hoervergleich_boxplot_${slug}.svg`);
      });
    });

    renderDataTable();
  }

  function renderSummaryCards() {
    els.summaryCards.innerHTML = "";
    const target = getTotalTrialsTarget();

    state.persons.forEach((person) => {
      const allMeans = [];
      let bestFreq = null;
      let bestDb = Infinity;
      let highestHeardFreq = null;

      state.frequencies.forEach((freq) => {
        const trials = (person.measurements && person.measurements[String(freq)]) || [];
        if (!trials.length) return;
        const vals = trials.map((t) => (typeof t === "number" ? t : t.db));
        const stats = computeStats(vals);
        if (!stats) return;
        allMeans.push(stats.mean);
        if (stats.mean < bestDb) {
          bestDb = stats.mean;
          bestFreq = freq;
        }
        const anyHeard = trials.some((t) => !(typeof t === "object" && t.notHeard));
        if (anyHeard) highestHeardFreq = freq;
      });

      const overallMean = allMeans.length
        ? allMeans.reduce((a, b) => a + b, 0) / allMeans.length
        : null;
      const done = getPersonCompletedCount(person);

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
          <span>Ø Hörschwelle über alle Frequenzen</span>
          <span>Empfindlichste Frequenz: <strong>${bestFreq ? formatFreq(bestFreq) + " (" + formatDb(bestDb) + ")" : "—"}</strong></span>
          <span>Höchste gehörte Frequenz: <strong>${highestHeardFreq ? formatFreq(highestHeardFreq) : "—"}</strong></span>
        </div>
      `;
      els.summaryCards.appendChild(card);
    });
  }

  function renderDataTable() {
    const rows = [];
    state.persons.forEach((person) => {
      state.frequencies.forEach((freq) => {
        const trials = (person.measurements && person.measurements[String(freq)]) || [];
        const vals = trials.map((t) => (typeof t === "number" ? t : t.db));
        const stats = computeStats(vals);
        if (!stats) return;
        rows.push({ person, freq, stats });
      });
    });

    if (!rows.length) {
      els.resultsTableContainer.innerHTML = "<p class='hint'>Keine Daten.</p>";
      return;
    }

    const html = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Person</th>
            <th>Frequenz</th>
            <th>Messungen (n)</th>
            <th>Mittelwert</th>
            <th>Median</th>
            <th>Q1 – Q3</th>
            <th>Min – Max</th>
            <th>Std.-Abw.</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              ({ person, freq, stats }) => `
            <tr>
              <td>
                <span class="color-dot" style="background:${person.color};margin-right:6px;vertical-align:middle;"></span>
                ${escapeHtml(person.name)}
              </td>
              <td>${formatFreq(freq)}</td>
              <td>${stats.n}</td>
              <td><strong>${formatDb(stats.mean)}</strong></td>
              <td>${formatDb(stats.median)}</td>
              <td>${formatDb(stats.q1)} bis ${formatDb(stats.q3)}</td>
              <td>${formatDb(stats.min)} bis ${formatDb(stats.max)}</td>
              <td>± ${stats.std.toFixed(1).replace(".", ",")} dB</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    `;
    els.resultsTableContainer.innerHTML = html;
  }

  [els.toggleAudiogramAxis, els.toggleShowPoints, els.toggleComparisonBands].forEach((cb) => {
    cb.addEventListener("change", renderResultsView);
  });

  els.btnDownloadComparisonSvg.addEventListener("click", () => {
    downloadSvg(lastComparisonSvg, "hoervergleich_vergleich.svg");
  });

  // ==================== EXPORT / IMPORT ====================
  els.btnExportJson.addEventListener("click", () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      ...state
    };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      "hoervergleich_daten.json",
      "application/json"
    );
  });

  els.btnExportCsv.addEventListener("click", () => {
    const header = ["Person", "Frequenz_Hz", "Messung_Nr", "Hoerschwelle_dBFS", "Nicht_Gehoert", "Mittelwert_dBFS"];
    const lines = [header.join(";")];

    state.persons.forEach((person) => {
      state.frequencies.forEach((freq) => {
        const trials = (person.measurements && person.measurements[String(freq)]) || [];
        const vals = trials.map((t) => (typeof t === "number" ? t : t.db));
        const stats = computeStats(vals);
        const meanStr = stats ? stats.mean.toFixed(2) : "";
        trials.forEach((t, idx) => {
          const db = typeof t === "number" ? t : t.db;
          const nh = typeof t === "object" && t.notHeard ? "ja" : "nein";
          lines.push([
            `"${person.name.replace(/"/g, '""')}"`,
            freq,
            idx + 1,
            db.toFixed(1),
            nh,
            meanStr
          ].join(";"));
        });
      });
    });

    downloadBlob("\uFEFF" + lines.join("\n"), "hoervergleich_daten.csv", "text/csv;charset=utf-8");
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
          throw new Error("Ungültiges Dateiformat.");
        }
        state = {
          config: parsed.config,
          frequencies: parsed.frequencies,
          persons: parsed.persons,
          activePersonIndex: 0
        };
        saveState();
        switchView("results");
      } catch (err) {
        alert("Import fehlgeschlagen: " + err.message);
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
  renderSetup();
})();
