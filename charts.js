/**
 * Pure SVG charting & statistics engine for hearing threshold comparison.
 * Renders a unified interactive chart supporting any combination of:
 *  - Multi-person / multi-ear boxplots (auto-offset side-by-side per frequency)
 *  - Connected mean frequency response curves
 *  - Individual trial dots & outlier markers
 *  - Optional Q1-Q3 quartile spread bands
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
      return (Number.isInteger(k) ? k : k.toFixed(1)) + " kHz";
    }
    return Math.round(hz) + " Hz";
  }

  function formatDb(db) {
    return db.toFixed(1) + " dB";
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

    const insetX = Math.min(48, plotW * 0.055);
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
        y: padding.top + plotH + 22,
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
    xTitle.textContent = "Frequency (logarithmic scale)";

    const yTitle = el("text", {
      x: 16,
      y: padding.top + plotH / 2,
      "text-anchor": "middle",
      fill: "#9aa4b8",
      "font-size": 12,
      transform: `rotate(-90 16 ${padding.top + plotH / 2})`
    }, g);
    yTitle.textContent = invertY
      ? "Hearing Threshold in dBFS (quieter at top)"
      : "Hearing Threshold in dBFS (quieter at bottom)";
  }

  /**
   * Render the unified interactive comparison & boxplot chart.
   * `seriesList`: array of { label, color, dashed, getTrials(freq) }
   * `diffSeriesList`: optional array of { label, color, getDiff(freq) -> { diffMean, diffMedian, leftMean, rightMean, leftMedian, rightMedian } | null }
   */
  function renderUnifiedChart(container, seriesList, frequencies, options) {
    const opts = Object.assign({
      invertY: false,
      showBoxplots: true,
      showMeans: true,
      showPoints: true,
      showBands: false,
      showLrDiff: false,
      diffSeriesList: [],
      yMin: -85,
      yMax: 0,
      onHover: null,
      onHoverDiff: null,
      onLeave: null
    }, options);

    const hasDiff = Boolean(opts.showLrDiff && opts.diffSeriesList && opts.diffSeriesList.length > 0);
    const width = 1160;
    const height = 470;
    const padding = { top: 26, right: hasDiff ? 72 : 32, bottom: 54, left: 70 };

    container.innerHTML = "";
    const svg = el("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": "Unified hearing comparison chart with boxplots and mean frequency curves"
    }, container);

    const scales = createScales(frequencies, width, height, padding, opts.invertY, opts.yMin, opts.yMax);
    drawAxes(svg, frequencies, scales, width, height, padding, opts.invertY, opts.yMin, opts.yMax);

    if (!seriesList.length && !hasDiff) {
      const msg = el("text", {
        x: padding.left + scales.plotW / 2,
        y: padding.top + scales.plotH / 2,
        "text-anchor": "middle",
        fill: "#9aa4b8",
        "font-size": 14
      }, svg);
      msg.textContent = "Select at least one participant above to display results.";
      return svg;
    }

    const { xScale, yScale } = scales;
    const nSeries = seriesList.length;

    // Compute clean horizontal slot & box width so multiple series never overlap
    let minGapPx = scales.plotW / Math.max(frequencies.length, 3);
    if (frequencies.length >= 2) {
      for (let i = 1; i < frequencies.length; i++) {
        const gap = Math.abs(xScale(frequencies[i]) - xScale(frequencies[i - 1]));
        if (gap > 0 && gap < minGapPx) minGapPx = gap;
      }
    }

    const groupSpan = Math.min(minGapPx * 0.72, nSeries * 26);
    const boxWidth = nSeries === 1
      ? Math.max(14, Math.min(34, minGapPx * 0.42))
      : Math.max(7, Math.min(20, (groupSpan / nSeries) * 0.78));
    const stepX = nSeries > 1 ? Math.min(boxWidth * 1.24, groupSpan / nSeries) : 0;

    const bandLayer = el("g", { class: "band-layer" }, svg);
    const boxLayer = el("g", { class: "boxplot-layer" }, svg);
    const meanLineLayer = el("g", { class: "mean-line-layer" }, svg);
    const hitLayer = el("g", { class: "hit-layer" }, svg);

    seriesList.forEach((series, sIdx) => {
      // Only offset horizontally when boxplots or individual points are shown for multiple series
      const useOffset = (opts.showBoxplots || opts.showPoints) && nSeries > 1;
      const dx = useOffset ? (sIdx - (nSeries - 1) / 2) * stepX : 0;

      const pts = [];
      frequencies.forEach((freq) => {
        const trials = series.getTrials(freq) || [];
        const values = trials.map((t) => (typeof t === "number" ? t : t.db));
        const stats = computeStats(values);
        if (!stats) return;

        pts.push({
          freq,
          stats,
          trials,
          cx: xScale(freq) + dx,
          baseX: xScale(freq),
          yMean: yScale(stats.mean),
          yMedian: yScale(stats.median),
          yQ1: yScale(stats.q1),
          yQ3: yScale(stats.q3),
          yWhiskerLow: yScale(stats.whiskerLow),
          yWhiskerHigh: yScale(stats.whiskerHigh)
        });
      });

      if (!pts.length) return;

      // 1) Optional Q1-Q3 spread band
      if (opts.showBands && pts.length >= 2) {
        const topEdge = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.cx.toFixed(1)} ${p.yQ3.toFixed(1)}`).join(" ");
        const bottomEdge = [...pts].reverse().map((p) => `L ${p.cx.toFixed(1)} ${p.yQ1.toFixed(1)}`).join(" ");
        el("path", {
          d: `${topEdge} ${bottomEdge} Z`,
          fill: series.color,
          "fill-opacity": series.dashed ? 0.08 : 0.12,
          stroke: "none"
        }, bandLayer);
      }

      // 2) Optional Boxplots
      if (opts.showBoxplots) {
        pts.forEach((p) => {
          // Whisker line
          el("line", {
            x1: p.cx,
            x2: p.cx,
            y1: p.yWhiskerLow,
            y2: p.yWhiskerHigh,
            stroke: series.color,
            "stroke-width": 1.5,
            "stroke-opacity": 0.85
          }, boxLayer);

          // Whisker caps
          const capHalf = boxWidth * 0.34;
          [p.yWhiskerLow, p.yWhiskerHigh].forEach((yw) => {
            el("line", {
              x1: p.cx - capHalf,
              x2: p.cx + capHalf,
              y1: yw,
              y2: yw,
              stroke: series.color,
              "stroke-width": 1.5,
              "stroke-opacity": 0.85
            }, boxLayer);
          });

          // IQR Box (Q1 to Q3)
          const boxTop = Math.min(p.yQ1, p.yQ3);
          const boxHeight = Math.max(2, Math.abs(p.yQ3 - p.yQ1));
          el("rect", {
            x: p.cx - boxWidth / 2,
            y: boxTop,
            width: boxWidth,
            height: boxHeight,
            fill: series.color,
            "fill-opacity": 0.24,
            stroke: series.color,
            "stroke-width": 1.7,
            "stroke-dasharray": series.dashed ? "4 2" : null,
            rx: 2.5
          }, boxLayer);

          // Median line
          el("line", {
            x1: p.cx - boxWidth / 2,
            x2: p.cx + boxWidth / 2,
            y1: p.yMedian,
            y2: p.yMedian,
            stroke: "#ffffff",
            "stroke-width": 1.8
          }, boxLayer);
        });
      }

      // 3) Optional individual trial dots
      if (opts.showPoints) {
        pts.forEach((p) => {
          p.stats.values.forEach((v, idx) => {
            const jitter = p.stats.values.length > 1
              ? ((idx / (p.stats.values.length - 1)) - 0.5) * (boxWidth * 0.5)
              : 0;
            const isOutlier = p.stats.outliers.includes(v);
            el("circle", {
              cx: p.cx + jitter,
              cy: yScale(v),
              r: isOutlier ? 3.4 : 2.3,
              fill: isOutlier ? "#fbbf24" : series.color,
              stroke: "#0f1117",
              "stroke-width": 0.8,
              "fill-opacity": isOutlier ? 0.95 : 0.78
            }, boxLayer);
          });
        });
      }

      // 4) Optional Connected Mean Curve & Markers
      if (opts.showMeans) {
        if (pts.length >= 2) {
          const pathD = pts
            .map((p, i) => `${i === 0 ? "M" : "L"} ${p.cx.toFixed(1)} ${p.yMean.toFixed(1)}`)
            .join(" ");
          el("path", {
            d: pathD,
            fill: "none",
            stroke: series.color,
            "stroke-width": 2.7,
            "stroke-dasharray": series.dashed ? "7 4" : null,
            "stroke-linejoin": "round",
            "stroke-linecap": "round"
          }, meanLineLayer);
        }

        pts.forEach((p) => {
          if (series.dashed) {
            el("circle", {
              cx: p.cx,
              cy: p.yMean,
              r: 4.6,
              fill: "#ffffff",
              stroke: series.color,
              "stroke-width": 2.2
            }, meanLineLayer);
          } else {
            const s = 5.2;
            const diamond = `M ${p.cx} ${p.yMean - s} L ${p.cx + s} ${p.yMean} L ${p.cx} ${p.yMean + s} L ${p.cx - s} ${p.yMean} Z`;
            el("path", {
              d: diamond,
              fill: "#ffffff",
              stroke: series.color,
              "stroke-width": 2.2
            }, meanLineLayer);
          }
        });
      }

      // 5) Interactive hover targets for every data point / boxplot
      pts.forEach((p) => {
        const targetTop = Math.min(p.yWhiskerLow, p.yWhiskerHigh, p.yMean) - 10;
        const targetBottom = Math.max(p.yWhiskerLow, p.yWhiskerHigh, p.yMean) + 10;
        const hitW = Math.max(boxWidth + 4, 16);
        const hitRect = el("rect", {
          x: p.cx - hitW / 2,
          y: Math.max(padding.top, targetTop),
          width: hitW,
          height: Math.max(22, targetBottom - targetTop),
          fill: "transparent",
          style: "cursor: pointer;"
        }, hitLayer);

        hitRect.addEventListener("mousemove", (ev) => {
          if (opts.onHover) opts.onHover(ev, series.label, series.color, p.freq, p.stats, p.trials);
        });
        hitRect.addEventListener("mouseleave", () => {
          if (opts.onLeave) opts.onLeave();
        });
      });
    });

    // 6) Optional Right - Left Difference Overlay (with secondary right Y-axis centered at 0 dB)
    if (hasDiff) {
      const diffLayer = el("g", { class: "diff-layer" }, svg);
      const diffHitLayer = el("g", { class: "diff-hit-layer" }, svg);

      // Compute symmetric Y range for R - L differences (at least ±20 dB)
      let maxAbsDiff = 20;
      const computedDiffSeries = opts.diffSeriesList.map((ds) => {
        const pts = [];
        frequencies.forEach((freq) => {
          const d = ds.getDiff(freq);
          if (d) {
            maxAbsDiff = Math.max(maxAbsDiff, Math.abs(d.diffMean), Math.abs(d.diffMedian));
            pts.push({ freq, data: d, x: xScale(freq) });
          }
        });
        return { series: ds, pts };
      });

      const diffLimit = Math.ceil(maxAbsDiff / 5) * 5;
      const yDiffScale = (val) => {
        const clamped = Math.max(-diffLimit, Math.min(diffLimit, val));
        const t = (clamped + diffLimit) / (2 * diffLimit);
        return padding.top + (1 - t) * scales.plotH;
      };

      const rightAxisX = padding.left + scales.plotW;
      const zeroY = yDiffScale(0);

      // Zero reference line for R - L = 0 dB
      el("line", {
        x1: padding.left,
        x2: rightAxisX,
        y1: zeroY,
        y2: zeroY,
        stroke: "#f59e0b",
        "stroke-width": 1.2,
        "stroke-dasharray": "5 4",
        "stroke-opacity": 0.65
      }, diffLayer);

      // Secondary right Y-axis line & ticks
      el("line", {
        x1: rightAxisX,
        x2: rightAxisX,
        y1: padding.top,
        y2: padding.top + scales.plotH,
        stroke: "#f59e0b",
        "stroke-width": 1.2,
        "stroke-opacity": 0.75
      }, diffLayer);

      const tickStep = diffLimit <= 25 ? 5 : 10;
      for (let v = -diffLimit; v <= diffLimit; v += tickStep) {
        const y = yDiffScale(v);
        el("line", {
          x1: rightAxisX,
          x2: rightAxisX + 5,
          y1: y,
          y2: y,
          stroke: "#f59e0b",
          "stroke-width": 1
        }, diffLayer);
        const lbl = el("text", {
          x: rightAxisX + 9,
          y: y + 4,
          "text-anchor": "start",
          fill: "#fcd34d",
          "font-size": 10.5
        }, diffLayer);
        lbl.textContent = (v > 0 ? "+" : "") + v + " dB";
      }

      const rightTitle = el("text", {
        x: width - 14,
        y: padding.top + scales.plotH / 2,
        "text-anchor": "middle",
        fill: "#fcd34d",
        "font-size": 11.5,
        transform: `rotate(90 ${width - 14} ${padding.top + scales.plotH / 2})`
      }, diffLayer);
      rightTitle.textContent = "Δ (R − L) Difference in dB";

      const nDiff = computedDiffSeries.length;
      const barW = nDiff > 1 ? Math.max(4, Math.min(10, 22 / nDiff)) : 10;

      computedDiffSeries.forEach(({ series, pts }, dIdx) => {
        if (!pts.length) return;
        const offsetX = nDiff > 1 ? (dIdx - (nDiff - 1) / 2) * (barW + 3) : 0;

        // Translucent stem bars from 0 dB to diffMean
        pts.forEach((p) => {
          const yVal = yDiffScale(p.data.diffMean);
          const top = Math.min(zeroY, yVal);
          const h = Math.max(1.5, Math.abs(yVal - zeroY));
          el("rect", {
            x: p.x + offsetX - barW / 2,
            y: top,
            width: barW,
            height: h,
            fill: series.color,
            "fill-opacity": 0.28,
            stroke: series.color,
            "stroke-width": 1,
            "stroke-opacity": 0.7,
            rx: 2
          }, diffLayer);
        });

        // Connected dotted line for Δ (R - L) Mean
        if (pts.length >= 2) {
          const pathD = pts
            .map((p, i) => `${i === 0 ? "M" : "L"} ${(p.x + offsetX).toFixed(1)} ${yDiffScale(p.data.diffMean).toFixed(1)}`)
            .join(" ");
          el("path", {
            d: pathD,
            fill: "none",
            stroke: series.color,
            "stroke-width": 2.2,
            "stroke-dasharray": "3 3",
            "stroke-linejoin": "round"
          }, diffLayer);
        }

        // Square markers + hover targets for R - L Diff
        pts.forEach((p) => {
          const cx = p.x + offsetX;
          const cy = yDiffScale(p.data.diffMean);
          el("rect", {
            x: cx - 4.2,
            y: cy - 4.2,
            width: 8.4,
            height: 8.4,
            fill: "#fbbf24",
            stroke: series.color,
            "stroke-width": 1.8,
            rx: 1.5
          }, diffLayer);

          const hit = el("circle", {
            cx,
            cy,
            r: 10,
            fill: "transparent",
            style: "cursor: pointer;"
          }, diffHitLayer);

          hit.addEventListener("mousemove", (ev) => {
            if (opts.onHoverDiff) opts.onHoverDiff(ev, series.label, series.color, p.freq, p.data);
          });
          hit.addEventListener("mouseleave", () => {
            if (opts.onLeave) opts.onLeave();
          });
        });
      });
    }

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
    renderUnifiedChart,
    downloadSvg
  };
})(window);
