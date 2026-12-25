/**
 * Pure SVG charting & statistics engine for hearing threshold comparison.
 * Renders:
 *  1) Combined multi-person mean frequency curves (+ optional Q1-Q3 spread bands), supporting L/R dashed/solid lines
 *  2) Individual per-person boxplot charts (single channel OR paired Left & Right boxplots) with connected mean lines
 */
(function (global) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function formatFreq(hz) {
    if (hz >= 1000) {
      const k = hz / 1000;
      return (Number.isInteger(k) ? k : k.toFixed(1).replace(".", ",")) + " kHz";
    }
    return Math.round(hz) + " Hz";
  }

  function formatDb(db) {
    return db.toFixed(1).replace(".", ",") + " dB";
  }

  function quantile(sorted, q) {
    if (!sorted.length) return null;
    if (sorted.length === 1) return sorted[0];
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    if (sorted[base + 1] !== undefined) {
      return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
    }
    return sorted[base];
  }

  /**
   * Compute full descriptive & boxplot statistics for an array of dB measurements.
   */
  function computeStats(values) {
    if (!values || values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const n = sorted.length;
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const mean = sum / n;
    const variance = sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / n;
    const std = Math.sqrt(variance);

    const q1 = quantile(sorted, 0.25);
    const median = quantile(sorted, 0.5);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;

    const lowerFence = q1 - 1.5 * iqr;
    const upperFence = q3 + 1.5 * iqr;

    const inliers = sorted.filter((v) => v >= lowerFence && v <= upperFence);
    const whiskerLow = inliers.length ? inliers[0] : sorted[0];
    const whiskerHigh = inliers.length ? inliers[inliers.length - 1] : sorted[n - 1];
    const outliers = sorted.filter((v) => v < lowerFence || v > upperFence);

    return {
      n,
      values: sorted,
      min: sorted[0],
      max: sorted[n - 1],
      q1,
      median,
      q3,
      iqr,
      whiskerLow,
      whiskerHigh,
      outliers,
      mean,
      std
    };
  }

  function createScales(frequencies, width, height, padding, invertY, yMin, yMax) {
    const plotW = width - padding.left - padding.right;
    const plotH = height - padding.top - padding.bottom;

    const minF = Math.min(...frequencies);
    const maxF = Math.max(...frequencies);
    const logMin = Math.log10(Math.max(10, minF));
    const logMax = Math.log10(Math.max(minF + 1, maxF));
    const logSpan = logMax - logMin || 1;

    const insetX = Math.min(38, plotW * 0.055);
    const innerW = Math.max(10, plotW - insetX * 2);

    const xScale = (freq) => {
      if (frequencies.length === 1) return padding.left + plotW / 2;
      const t = (Math.log10(freq) - logMin) / logSpan;
      return padding.left + insetX + t * innerW;
    };

    const yScale = (db) => {
      const clamped = Math.max(yMin, Math.min(yMax, db));
      const t = (clamped - yMin) / (yMax - yMin);
      if (invertY) {
        return padding.top + t * plotH;
      }
      return padding.top + (1 - t) * plotH;
    };

    return { xScale, yScale, plotW, plotH };
  }

  function drawAxes(svg, frequencies, scales, width, height, padding, invertY, yMin, yMax) {
    const { xScale, yScale, plotW, plotH } = scales;
    const g = el("g", { class: "chart-axes" }, svg);

    el("rect", {
      x: padding.left,
      y: padding.top,
      width: plotW,
      height: plotH,
      fill: "#12151e",
      rx: 6
    }, g);

    for (let db = Math.ceil(yMin / 10) * 10; db <= yMax; db += 10) {
      const y = yScale(db);
      el("line", {
        x1: padding.left,
        x2: padding.left + plotW,
        y1: y,
        y2: y,
        stroke: "#23293a",
        "stroke-width": 1
      }, g);

      const label = el("text", {
        x: padding.left - 10,
        y: y + 4,
        "text-anchor": "end",
        fill: "#9aa4b8",
        "font-size": 11
      }, g);
      label.textContent = db + " dB";
    }

    frequencies.forEach((freq) => {
      const x = xScale(freq);
      el("line", {
        x1: x,
        x2: x,
        y1: padding.top,
        y2: padding.top + plotH,
        stroke: "#1d2232",
        "stroke-width": 1,
        "stroke-dasharray": "3 3"
      }, g);

      const label = el("text", {
        x: x,
        y: padding.top + plotH + 20,
        "text-anchor": "middle",
        fill: "#cbd5e1",
        "font-size": 11
      }, g);
      label.textContent = formatFreq(freq);
    });

    el("line", {
      x1: padding.left,
      x2: padding.left,
      y1: padding.top,
      y2: padding.top + plotH,
      stroke: "#364059",
      "stroke-width": 1.2
    }, g);

    el("line", {
      x1: padding.left,
      x2: padding.left + plotW,
      y1: padding.top + plotH,
      y2: padding.top + plotH,
      stroke: "#364059",
      "stroke-width": 1.2
    }, g);

    const xTitle = el("text", {
      x: padding.left + plotW / 2,
      y: height - 10,
      "text-anchor": "middle",
      fill: "#9aa4b8",
      "font-size": 12
    }, g);
    xTitle.textContent = "Frequenz (logarithmische Skala)";

    const yTitle = el("text", {
      x: 16,
      y: padding.top + plotH / 2,
      "text-anchor": "middle",
      fill: "#9aa4b8",
      "font-size": 12,
      transform: `rotate(-90 16 ${padding.top + plotH / 2})`
    }, g);
    yTitle.textContent = invertY
      ? "Hörschwelle in dBFS (leiser oben)"
      : "Hörschwelle in dBFS (leiser unten)";
  }

  /**
   * Render a per-person Boxplot chart with bold lines connecting all means across frequencies.
   * `seriesList` has 1 entry (e.g. "Beide Ohren", or filtered L/R) or 2 entries (Left & Right paired side-by-side).
   * Each series: { label, color, dashed, getTrials(freq) }
   */
  function renderPersonBoxplot(container, personName, seriesList, frequencies, options) {
    const opts = Object.assign({
      invertY: false,
      showPoints: true,
      yMin: -85,
      yMax: 0,
      onHover: null,
      onLeave: null
    }, options);

    const width = 860;
    const height = 340;
    const padding = { top: 24, right: 26, bottom: 50, left: 68 };

    container.innerHTML = "";
    const svg = el("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Boxplot-Diagramm mit Mittelwert-Frequenzverlauf für ${personName}`
    }, container);

    const scales = createScales(frequencies, width, height, padding, opts.invertY, opts.yMin, opts.yMax);
    drawAxes(svg, frequencies, scales, width, height, padding, opts.invertY, opts.yMin, opts.yMax);

    const { xScale, yScale } = scales;
    const isPaired = seriesList.length > 1;
    const slotW = scales.plotW / Math.max(frequencies.length, 3);
    const boxWidth = isPaired
      ? Math.max(10, Math.min(20, slotW * 0.24))
      : Math.max(14, Math.min(34, slotW * 0.42));
    const pairOffset = isPaired ? boxWidth * 0.62 : 0;

    const boxLayer = el("g", { class: "boxplot-layer" }, svg);
    const meanLineLayer = el("g", { class: "mean-line-layer" }, svg);
    const hitLayer = el("g", { class: "hit-layer" }, svg);

    seriesList.forEach((series, sIdx) => {
      const dx = isPaired ? (sIdx === 0 ? -pairOffset : pairOffset) : 0;
      const meanPoints = [];

      frequencies.forEach((freq) => {
        const trials = series.getTrials(freq) || [];
        const values = trials.map((t) => (typeof t === "number" ? t : t.db));
        const stats = computeStats(values);
        if (!stats) return;

        const cx = xScale(freq) + dx;
        const yWhiskerLow = yScale(stats.whiskerLow);
        const yWhiskerHigh = yScale(stats.whiskerHigh);
        const yQ1 = yScale(stats.q1);
        const yQ3 = yScale(stats.q3);
        const yMedian = yScale(stats.median);
        const yMean = yScale(stats.mean);

        meanPoints.push({ x: cx, y: yMean, freq, stats, trials });

        // Whisker vertical line
        el("line", {
          x1: cx,
          x2: cx,
          y1: yWhiskerLow,
          y2: yWhiskerHigh,
          stroke: series.color,
          "stroke-width": 1.6,
          "stroke-opacity": 0.85
        }, boxLayer);

        // Whisker caps
        const capHalf = boxWidth * 0.34;
        [yWhiskerLow, yWhiskerHigh].forEach((yw) => {
          el("line", {
            x1: cx - capHalf,
            x2: cx + capHalf,
            y1: yw,
            y2: yw,
            stroke: series.color,
            "stroke-width": 1.6,
            "stroke-opacity": 0.85
          }, boxLayer);
        });

        // IQR Box (Q1 to Q3)
        const boxTop = Math.min(yQ1, yQ3);
        const boxHeight = Math.max(2, Math.abs(yQ3 - yQ1));
        el("rect", {
          x: cx - boxWidth / 2,
          y: boxTop,
          width: boxWidth,
          height: boxHeight,
          fill: series.color,
          "fill-opacity": 0.24,
          stroke: series.color,
          "stroke-width": 1.8,
          "stroke-dasharray": series.dashed ? "4 2" : null,
          rx: 3
        }, boxLayer);

        // Median line
        el("line", {
          x1: cx - boxWidth / 2,
          x2: cx + boxWidth / 2,
          y1: yMedian,
          y2: yMedian,
          stroke: "#ffffff",
          "stroke-width": 2
        }, boxLayer);

        // Individual measurement dots
        if (opts.showPoints) {
          stats.values.forEach((v, idx) => {
            const jitter = stats.values.length > 1
              ? ((idx / (stats.values.length - 1)) - 0.5) * (boxWidth * 0.52)
              : 0;
            const isOutlier = stats.outliers.includes(v);
            el("circle", {
              cx: cx + jitter,
              cy: yScale(v),
              r: isOutlier ? 3.5 : 2.4,
              fill: isOutlier ? "#fbbf24" : series.color,
              stroke: "#0f1117",
              "stroke-width": 0.85,
              "fill-opacity": isOutlier ? 0.95 : 0.78
            }, boxLayer);
          });
        }

        // Hover target column for this boxplot
        const hitW = isPaired ? Math.max(boxWidth + 4, 16) : Math.max(boxWidth, 26);
        const hitRect = el("rect", {
          x: cx - hitW / 2,
          y: padding.top,
          width: hitW,
          height: scales.plotH,
          fill: "transparent",
          style: "cursor: crosshair;"
        }, hitLayer);

        hitRect.addEventListener("mousemove", (ev) => {
          if (opts.onHover) opts.onHover(ev, series.label, series.color, freq, stats, trials);
        });
        hitRect.addEventListener("mouseleave", () => {
          if (opts.onLeave) opts.onLeave();
        });
      });

      // Connected Mean Line (Frequenzverlauf)
      if (meanPoints.length >= 2) {
        const pathD = meanPoints
          .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
          .join(" ");

        el("path", {
          d: pathD,
          fill: "none",
          stroke: series.color,
          "stroke-width": 2.6,
          "stroke-dasharray": series.dashed ? "6 4" : null,
          "stroke-linejoin": "round",
          "stroke-linecap": "round"
        }, meanLineLayer);
      }

      // Mean markers
      meanPoints.forEach((p) => {
        if (series.dashed) {
          el("circle", {
            cx: p.x,
            cy: p.y,
            r: 4.5,
            fill: "#ffffff",
            stroke: series.color,
            "stroke-width": 2.2
          }, meanLineLayer);
        } else {
          const s = 5.2;
          const diamond = `M ${p.x} ${p.y - s} L ${p.x + s} ${p.y} L ${p.x} ${p.y + s} L ${p.x - s} ${p.y} Z`;
          el("path", {
            d: diamond,
            fill: "#ffffff",
            stroke: series.color,
            "stroke-width": 2.2
          }, meanLineLayer);
        }
      });
    });

    return svg;
  }

  /**
   * Render combined multi-person comparison chart (connected mean frequency curves + optional Q1-Q3 bands).
   * `seriesList`: array of { label, color, dashed, getTrials(freq) }
   */
  function renderComparisonChart(container, seriesList, frequencies, options) {
    const opts = Object.assign({
      invertY: false,
      showBands: true,
      yMin: -85,
      yMax: 0,
      onHover: null,
      onLeave: null
    }, options);

    const width = 960;
    const height = 390;
    const padding = { top: 24, right: 28, bottom: 52, left: 68 };

    container.innerHTML = "";
    const svg = el("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": "Vergleichsdiagramm der Mittelwert-Frequenzverläufe aller Personen"
    }, container);

    const scales = createScales(frequencies, width, height, padding, opts.invertY, opts.yMin, opts.yMax);
    drawAxes(svg, frequencies, scales, width, height, padding, opts.invertY, opts.yMin, opts.yMax);

    const { xScale, yScale } = scales;
    const bandLayer = el("g", { class: "band-layer" }, svg);
    const lineLayer = el("g", { class: "line-layer" }, svg);
    const dotLayer = el("g", { class: "dot-layer" }, svg);

    seriesList.forEach((series) => {
      const pts = [];
      frequencies.forEach((freq) => {
        const trials = series.getTrials(freq) || [];
        const values = trials.map((t) => (typeof t === "number" ? t : t.db));
        const stats = computeStats(values);
        if (stats) {
          pts.push({
            freq,
            stats,
            trials,
            x: xScale(freq),
            yMean: yScale(stats.mean),
            yQ1: yScale(stats.q1),
            yQ3: yScale(stats.q3)
          });
        }
      });

      if (!pts.length) return;

      if (opts.showBands && pts.length >= 2) {
        const topEdge = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.yQ3.toFixed(1)}`).join(" ");
        const bottomEdge = [...pts].reverse().map((p) => `L ${p.x.toFixed(1)} ${p.yQ1.toFixed(1)}`).join(" ");
        el("path", {
          d: `${topEdge} ${bottomEdge} Z`,
          fill: series.color,
          "fill-opacity": series.dashed ? 0.08 : 0.12,
          stroke: "none"
        }, bandLayer);
      }

      if (pts.length >= 2) {
        const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.yMean.toFixed(1)}`).join(" ");
        el("path", {
          d: pathD,
          fill: "none",
          stroke: series.color,
          "stroke-width": 2.7,
          "stroke-dasharray": series.dashed ? "7 4" : null,
          "stroke-linejoin": "round",
          "stroke-linecap": "round"
        }, lineLayer);
      }

      pts.forEach((p) => {
        const dot = el("circle", {
          cx: p.x,
          cy: p.yMean,
          r: 4.8,
          fill: series.dashed ? "#0f1117" : series.color,
          stroke: series.dashed ? series.color : "#0f1117",
          "stroke-width": 2,
          style: "cursor: pointer;"
        }, dotLayer);

        dot.addEventListener("mousemove", (ev) => {
          if (opts.onHover) opts.onHover(ev, series.label, series.color, p.freq, p.stats, p.trials);
        });
        dot.addEventListener("mouseleave", () => {
          if (opts.onLeave) opts.onLeave();
        });
      });
    });

    return svg;
  }

  /**
   * Download an SVG element as a standalone `.svg` file.
   */
  function downloadSvg(svgEl, filename) {
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true);
    clone.setAttribute("xmlns", SVG_NS);
    const bg = document.createElementNS(SVG_NS, "rect");
    bg.setAttribute("width", "100%");
    bg.setAttribute("height", "100%");
    bg.setAttribute("fill", "#171a23");
    clone.insertBefore(bg, clone.firstChild);

    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(clone);
    const blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  global.HearingCharts = {
    computeStats,
    formatFreq,
    formatDb,
    renderPersonBoxplot,
    renderComparisonChart,
    downloadSvg
  };
})(window);
