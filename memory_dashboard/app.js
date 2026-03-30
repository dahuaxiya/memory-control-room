const state = {
  autoRefresh: true,
  snapshot: null,
  timer: null,
  search: "",
  minimumMemoryMb: 0,
  pendingPids: new Set(),
  interpretationPending: false,
  pieCharts: {
    rss: null,
    footprint: null,
  },
  pieSlices: {
    rss: [],
    footprint: [],
  },
  activePieKeys: {
    rss: null,
    footprint: null,
  },
};

const MAX_PIE_SLICES = 12;

const PIE_METRICS = {
  rss: {
    valueKey: "rssBytes",
    label: "RSS",
    detailLabel: "Footprint",
  },
  footprint: {
    valueKey: "footprintBytes",
    label: "Footprint",
    detailLabel: "RSS",
  },
};

const elements = {
  refreshButton: document.getElementById("refresh-button"),
  autoRefreshToggle: document.getElementById("auto-refresh-toggle"),
  lastUpdated: document.getElementById("last-updated"),
  metricTotal: document.getElementById("metric-total"),
  metricUsed: document.getElementById("metric-used"),
  metricCompressed: document.getElementById("metric-compressed"),
  metricSwap: document.getElementById("metric-swap"),
  pressureStatus: document.getElementById("pressure-status"),
  pressureDetail: document.getElementById("pressure-detail"),
  memoryBar: document.getElementById("memory-bar"),
  memoryLegend: document.getElementById("memory-legend"),
  appGroups: document.getElementById("app-groups"),
  rssPieCanvas: document.getElementById("rss-pie-canvas"),
  rssPieLegend: document.getElementById("rss-pie-legend"),
  rssPieSummary: document.getElementById("rss-pie-summary"),
  rssPieTotal: document.getElementById("rss-pie-total"),
  footprintPieCanvas: document.getElementById("footprint-pie-canvas"),
  footprintPieLegend: document.getElementById("footprint-pie-legend"),
  footprintPieSummary: document.getElementById("footprint-pie-summary"),
  footprintPieTotal: document.getElementById("footprint-pie-total"),
  processTableBody: document.getElementById("process-table-body"),
  searchInput: document.getElementById("search-input"),
  memoryFilter: document.getElementById("memory-filter"),
  interpretButton: document.getElementById("interpret-button"),
  interpretMeta: document.getElementById("interpret-meta"),
  interpretationOutput: document.getElementById("interpretation-output"),
  toast: document.getElementById("toast"),
};

const pieViews = {
  rss: {
    canvas: elements.rssPieCanvas,
    legend: elements.rssPieLegend,
    summary: elements.rssPieSummary,
    total: elements.rssPieTotal,
  },
  footprint: {
    canvas: elements.footprintPieCanvas,
    legend: elements.footprintPieLegend,
    summary: elements.footprintPieSummary,
    total: elements.footprintPieTotal,
  },
};

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(value >= 10 || exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

function formatOptionalBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "n/a";
  }
  return formatBytes(bytes);
}

function formatPercent(value) {
  return `${value.toFixed(value >= 10 ? 0 : 1)}%`;
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function processColor(index) {
  const hue = (index * 41 + 188) % 360;
  const saturation = 68 + (index % 3) * 6;
  const lightness = 56 - (index % 4) * 4;
  return `hsl(${hue}deg ${saturation}% ${lightness}%)`;
}

function pieSliceKey(process) {
  return process.pid === null ? "group:other" : `pid:${process.pid}`;
}

function primaryProcessBytes(process) {
  return process.footprintBytes || process.rssBytes;
}

function buildPieSlices(rows, metricKey) {
  const { valueKey, label } = PIE_METRICS[metricKey];
  const sortedRows = [...rows].sort(
    (left, right) =>
      (right[valueKey] || 0) - (left[valueKey] || 0) ||
      right.rssBytes - left.rssBytes ||
      right.pid - left.pid
  );
  const totalBytes = sortedRows.reduce((sum, process) => sum + (process[valueKey] || 0), 0);
  const visible = sortedRows.slice(0, MAX_PIE_SLICES).map((process, index) => ({
    ...process,
    sliceKey: pieSliceKey(process),
    color: processColor(index),
    metricKey,
    metricLabel: label,
    metricBytes: process[valueKey] || 0,
    otherCount: 0,
  }));

  if (sortedRows.length > MAX_PIE_SLICES) {
    const remainder = sortedRows.slice(MAX_PIE_SLICES);
    visible.push({
      pid: null,
      appName: "Other visible processes",
      ucomm: `${remainder.length} smaller processes`,
      commandShort: `Grouped for readability from ${remainder.length} smaller visible processes.`,
      rssBytes: remainder.reduce((sum, process) => sum + process.rssBytes, 0),
      footprintBytes: remainder.reduce((sum, process) => sum + (process.footprintBytes || 0), 0),
      sliceKey: "group:other",
      color: "hsl(218deg 18% 44%)",
      metricKey,
      metricLabel: label,
      metricBytes: remainder.reduce((sum, process) => sum + (process[valueKey] || 0), 0),
      otherCount: remainder.length,
    });
  }

  return {
    totalBytes,
    sortedRows,
    slices: visible.map((slice, index) => ({
      ...slice,
      share: totalBytes ? slice.metricBytes / totalBytes : 0,
      dataIndex: index,
    })),
  };
}

function ensurePieChart(metricKey) {
  const chart = state.pieCharts[metricKey];
  const view = pieViews[metricKey];
  if (chart || !window.echarts || !view.canvas) {
    return chart;
  }

  const instance = window.echarts.init(view.canvas, null, { renderer: "canvas" });
  instance.on("mouseover", (params) => {
    if (params.componentType !== "series") {
      return;
    }
    setActivePieLegend(metricKey, params.data?.sliceKey ?? null);
  });
  instance.on("globalout", () => {
    setActivePieLegend(metricKey, null);
  });
  window.addEventListener("resize", () => {
    state.pieCharts[metricKey]?.resize();
  });
  state.pieCharts[metricKey] = instance;
  return instance;
}

function setActivePieLegend(metricKey, sliceKey = null) {
  state.activePieKeys[metricKey] = sliceKey;
  for (const item of pieViews[metricKey].legend.querySelectorAll(".process-pie-item")) {
    item.classList.toggle("is-active", item.dataset.sliceKey === sliceKey);
  }
}

function focusPieSlice(metricKey, sliceKey) {
  const chart = ensurePieChart(metricKey);
  const slice = state.pieSlices[metricKey].find((item) => item.sliceKey === sliceKey);
  if (!chart || !slice) {
    return;
  }
  chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: slice.dataIndex });
  chart.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: slice.dataIndex });
  setActivePieLegend(metricKey, sliceKey);
}

function clearPieFocus(metricKey) {
  const chart = ensurePieChart(metricKey);
  const active = state.pieSlices[metricKey].find((item) => item.sliceKey === state.activePieKeys[metricKey]);
  if (chart && active) {
    chart.dispatchAction({ type: "downplay", seriesIndex: 0, dataIndex: active.dataIndex });
    chart.dispatchAction({ type: "hideTip" });
  }
  setActivePieLegend(metricKey, null);
}

function bindPieLegendInteractions(metricKey) {
  for (const item of pieViews[metricKey].legend.querySelectorAll(".process-pie-item")) {
    item.addEventListener("mouseenter", () => {
      focusPieSlice(metricKey, item.dataset.sliceKey);
    });
    item.addEventListener("mouseleave", () => clearPieFocus(metricKey));
  }
}

function pieTooltipFormatter(params) {
  const slice = params.data;
  if (!slice) {
    return "";
  }

  const lines = [
    `<div class="echarts-pie-tooltip-title">${escapeHtml(slice.appName)}</div>`,
  ];

  if (slice.pid !== null) {
    lines.push(`<div class="echarts-pie-tooltip-meta">pid ${slice.pid} · ${escapeHtml(slice.ucomm)}</div>`);
  } else {
    lines.push(`<div class="echarts-pie-tooltip-meta">${escapeHtml(slice.ucomm)}</div>`);
  }

  lines.push(
    `<div class="echarts-pie-tooltip-metric">${escapeHtml(slice.metricLabel)} ${formatBytes(slice.metricBytes)} · ${formatPercent(slice.share * 100)}</div>`
  );
  lines.push(
    `<div class="echarts-pie-tooltip-meta">RSS ${formatBytes(slice.rssBytes)} · Footprint ${formatOptionalBytes(slice.footprintBytes)}</div>`
  );
  lines.push(`<div class="echarts-pie-tooltip-command">${escapeHtml(slice.commandShort)}</div>`);

  return lines.join("");
}

function showToast(message, tone = "info") {
  elements.toast.textContent = message;
  elements.toast.dataset.tone = tone;
  elements.toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    elements.toast.hidden = true;
  }, 3200);
}

function pressureSummary(overview) {
  const pressure = overview.memory.pressureFreePercent;
  const swapUsed = overview.swap.usedBytes;
  const swapTotal = overview.swap.totalBytes || 1;
  const swapRatio = swapUsed / swapTotal;

  if (pressure !== null && pressure >= 45 && swapRatio < 0.25) {
    return {
      label: "Stable",
      detail: "Enough headroom for normal interactive work. Swap is present but not dominating.",
    };
  }
  if ((pressure !== null && pressure >= 25) || swapRatio < 0.55) {
    return {
      label: "Watch",
      detail: "The machine is workable, but one more large app or browser session can push it into noticeable lag.",
    };
  }
  return {
    label: "Tight",
    detail: "Memory is heavily recycled or swapped. Close a large app or restart if the machine still feels sticky.",
  };
}

function renderOverview(snapshot) {
  const overview = snapshot.overview;
  const memory = overview.memory;
  const swap = overview.swap;
  const total = memory.totalBytes || 1;
  const usedRatio = memory.usedBytes / total;
  const swapRatio = swap.totalBytes ? swap.usedBytes / swap.totalBytes : 0;
  const pressure = pressureSummary(overview);

  elements.metricTotal.textContent = formatBytes(memory.totalBytes);
  elements.metricUsed.textContent = `${formatBytes(memory.usedBytes)} · ${formatPercent(usedRatio * 100)}`;
  elements.metricCompressed.textContent = formatBytes(memory.compressedBytes);
  elements.metricSwap.textContent = `${formatBytes(swap.usedBytes)} / ${formatBytes(swap.totalBytes)}`;
  elements.pressureStatus.textContent = pressure.label;
  elements.pressureDetail.textContent =
    `${pressure.detail} Memory free score: ${memory.pressureFreePercent ?? "n/a"}%. ` +
    `Swap fill: ${formatPercent(swapRatio * 100)}.`;

  const segments = [
    { label: "Active", bytes: memory.activeBytes, className: "seg-active" },
    { label: "Inactive", bytes: memory.inactiveBytes, className: "seg-inactive" },
    { label: "Wired", bytes: memory.wiredBytes, className: "seg-wired" },
    { label: "Compressed", bytes: memory.compressedBytes, className: "seg-compressed" },
    { label: "Available", bytes: memory.availableBytes, className: "seg-available" },
  ];

  elements.memoryBar.innerHTML = segments
    .map((segment) => {
      const width = Math.max((segment.bytes / total) * 100, 0.8);
      return `<div class="bar-segment ${segment.className}" style="width:${width}%"></div>`;
    })
    .join("");

  elements.memoryLegend.innerHTML = segments
    .map((segment) => {
      return `
        <div class="legend-item">
          <span class="legend-swatch ${segment.className}"></span>
          <div>
            <span class="legend-label">${segment.label}</span>
            <span class="legend-value">${formatBytes(segment.bytes)}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderAppGroups(snapshot) {
  const groups = snapshot.appGroups.slice(0, 8);
  if (!groups.length) {
    elements.appGroups.innerHTML = '<p class="meta-text">No current-user processes found.</p>';
    return;
  }

  elements.appGroups.innerHTML = groups
    .map((group) => {
      const footprintPercent = group.footprintPercent || group.memoryPercent;
      return `
        <article class="app-card">
          <div class="app-card-top">
            <div>
              <div class="app-name">${escapeHtml(group.appName)}</div>
              <div class="app-meta">${group.count} proc · ${group.killableCount} killable · CPU ${formatPercent(group.cpuPercent)}</div>
            </div>
            <div class="app-value-stack">
              <div class="app-name">${formatOptionalBytes(group.footprintBytes)}</div>
              <div class="app-subtitle">RSS ${formatBytes(group.rssBytes)}</div>
            </div>
          </div>
          <div class="app-bar">
            <div class="app-bar-fill" style="width:${Math.max(footprintPercent, 2)}%"></div>
          </div>
        </article>
      `;
    })
    .join("");
}

function filteredProcesses(snapshot) {
  return snapshot.processes.filter((process) => {
    const matchesSearch =
      !state.search ||
      `${process.appName} ${process.command}`.toLowerCase().includes(state.search.toLowerCase());
    const matchesSize = primaryProcessBytes(process) >= state.minimumMemoryMb * 1024 * 1024;
    return matchesSearch && matchesSize;
  });
}

function renderMetricPie(metricKey, snapshot) {
  const chart = ensurePieChart(metricKey);
  const view = pieViews[metricKey];
  const rows = filteredProcesses(snapshot);
  const totalNote = metricKey === "footprint" ? " Footprint sums can exceed installed RAM." : "";

  if (!rows.length) {
    state.pieSlices[metricKey] = [];
    chart?.clear();
    view.total.textContent = "0 B";
    view.summary.textContent = `No visible processes match the current filters.${totalNote}`;
    view.legend.innerHTML =
      '<div class="process-pie-empty">Adjust the filters to draw the memory distribution pie.</div>';
    return;
  }

  const { totalBytes, sortedRows, slices } = buildPieSlices(rows, metricKey);
  if (!totalBytes) {
    state.pieSlices[metricKey] = [];
    chart?.clear();
    view.total.textContent = "0 B";
    view.summary.textContent = `${PIE_METRICS[metricKey].label} data is unavailable for the current process set.${totalNote}`;
    view.legend.innerHTML =
      '<div class="process-pie-empty">No non-zero metric values were returned for the visible processes.</div>';
    return;
  }

  state.pieSlices[metricKey] = slices;
  chart?.setOption(
    {
      animationDuration: 260,
      tooltip: {
        trigger: "item",
        borderWidth: 1,
        borderColor: "rgba(142, 240, 195, 0.2)",
        backgroundColor: "rgba(6, 16, 25, 0.96)",
        padding: [12, 14],
        textStyle: {
          color: "#edf6ff",
          fontFamily: '"IBM Plex Sans", "Avenir Next", "Segoe UI", sans-serif',
          fontSize: 12,
        },
        formatter: pieTooltipFormatter,
      },
      series: [
        {
          type: "pie",
          radius: ["42%", "78%"],
          center: ["50%", "50%"],
          avoidLabelOverlap: true,
          label: { show: false },
          labelLine: { show: false },
          selectedMode: false,
          itemStyle: {
            borderColor: "#08101c",
            borderWidth: 2,
          },
          emphasis: {
            scale: true,
            scaleSize: 6,
            itemStyle: {
              shadowBlur: 18,
              shadowColor: "rgba(0, 0, 0, 0.32)",
            },
          },
          data: slices.map((slice) => ({
            ...slice,
            name: slice.appName,
            value: slice.metricBytes,
            itemStyle: { color: slice.color },
          })),
        },
      ],
    },
    true
  );

  view.total.textContent = formatBytes(totalBytes);
  const baseSummary = sortedRows.length > MAX_PIE_SLICES
    ? `Showing top ${MAX_PIE_SLICES} processes plus Other · ${sortedRows.length} visible processes total.`
    : `Showing ${sortedRows.length} visible processes · largest slice ${sortedRows[0].appName} (${formatPercent(
        slices[0].share * 100
      )}).`;
  view.summary.textContent = `${baseSummary}${totalNote}`;
  view.legend.innerHTML = slices
    .map((slice) => {
      const secondaryMetric = metricKey === "rss"
        ? `Footprint ${formatOptionalBytes(slice.footprintBytes)}`
        : `RSS ${formatBytes(slice.rssBytes)}`;
      return `
        <article class="process-pie-item" data-slice-key="${slice.sliceKey}">
          <span class="process-pie-swatch" style="background:${slice.color}"></span>
          <div>
            <span class="process-pie-name">${escapeHtml(slice.appName)}${slice.pid === null ? "" : ` · pid ${slice.pid}`}</span>
            <span class="process-pie-meta">${escapeHtml(slice.ucomm)} · ${escapeHtml(secondaryMetric)}</span>
          </div>
          <div class="process-pie-value">
            <span class="process-pie-rss">${formatBytes(slice.metricBytes)}</span>
            <span class="process-pie-share">${formatPercent(slice.share * 100)}</span>
          </div>
        </article>
      `;
    })
    .join("");
  bindPieLegendInteractions(metricKey);
  setActivePieLegend(metricKey, null);
}

function renderProcesses(snapshot) {
  const rows = [...filteredProcesses(snapshot)].sort(
    (left, right) =>
      primaryProcessBytes(right) - primaryProcessBytes(left) ||
      right.rssBytes - left.rssBytes ||
      right.pid - left.pid
  );
  if (!rows.length) {
    elements.processTableBody.innerHTML = `
      <tr>
        <td colspan="7"><span class="meta-text">No processes match the current filters.</span></td>
      </tr>
    `;
    return;
  }

  elements.processTableBody.innerHTML = rows
    .map((process) => {
      const disabled = !process.killable || state.pendingPids.has(process.pid);
      const label = process.killable
        ? "Terminate"
        : process.protectedReason
          ? `Protected: ${process.protectedReason}`
          : "Protected";
      return `
        <tr>
          <td>
            <div class="app-cell">
              <strong>${escapeHtml(process.appName)}</strong>
              <span class="app-subtitle">${escapeHtml(process.ucomm)}</span>
            </div>
          </td>
          <td>${process.pid}</td>
          <td>${formatPercent(process.cpuPercent)}</td>
          <td>${formatBytes(process.rssBytes)}</td>
          <td>${formatOptionalBytes(process.footprintBytes)}</td>
          <td class="command-cell" title="${escapeHtml(process.command)}">${escapeHtml(process.commandShort)}</td>
          <td>
            ${
              process.killable
                ? `<button class="terminate-button" data-pid="${process.pid}" ${disabled ? "disabled" : ""}>${state.pendingPids.has(process.pid) ? "Sending..." : "Terminate"}</button>`
                : `<span class="pill pill-danger">${escapeHtml(label)}</span>`
            }
          </td>
        </tr>
      `;
    })
    .join("");

  for (const button of elements.processTableBody.querySelectorAll(".terminate-button")) {
    button.addEventListener("click", () => terminateProcess(Number(button.dataset.pid)));
  }
}

function setInterpretationState({ loading = false, text = null, meta = null } = {}) {
  state.interpretationPending = loading;
  elements.interpretButton.disabled = loading;
  elements.interpretButton.textContent = loading ? "Running..." : "Run AI Interpretation";
  elements.interpretationOutput.classList.toggle("is-loading", loading);
  if (text !== null) {
    elements.interpretationOutput.textContent = text;
  }
  if (meta !== null) {
    elements.interpretMeta.textContent = meta;
  }
}

async function terminateProcess(pid) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    return;
  }
  const process = snapshot.processes.find((item) => item.pid === pid);
  if (!process) {
    showToast(`Process ${pid} is no longer present.`, "error");
    return;
  }

  const confirmation = window.confirm(
    `Send SIGTERM to ${process.appName} (pid ${pid})?\n\nThis only targets the selected process.`
  );
  if (!confirmation) {
    return;
  }

  state.pendingPids.add(pid);
  renderProcesses(snapshot);
  try {
    const response = await fetch(`/api/processes/${pid}/terminate`, { method: "POST" });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || `Failed to terminate ${pid}`);
    }
    showToast(payload.message || `Sent SIGTERM to ${pid}`);
    await loadSnapshot();
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    state.pendingPids.delete(pid);
    if (state.snapshot) {
      renderProcesses(state.snapshot);
    }
  }
}

async function runInterpretation() {
  setInterpretationState({
    loading: true,
    text: "Generating interpretation from the current snapshot...",
    meta: "Calling the current Codex provider...",
  });
  try {
    const response = await fetch("/api/interpretation", { method: "POST" });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Failed to generate interpretation");
    }
    const meta = `Generated ${new Date(payload.generatedAt).toLocaleTimeString()} · ${payload.model} via ${payload.provider}${payload.endpoint ? ` ${payload.endpoint}` : ""}`;
    setInterpretationState({
      loading: false,
      text: payload.text,
      meta,
    });
  } catch (error) {
    setInterpretationState({
      loading: false,
      text: "Interpretation request failed. Check the error toast and try again.",
      meta: "AI readout unavailable.",
    });
    showToast(error.message, "error");
  }
}

function renderSnapshot(snapshot) {
  state.snapshot = snapshot;
  renderOverview(snapshot);
  renderAppGroups(snapshot);
  renderMetricPie("rss", snapshot);
  renderMetricPie("footprint", snapshot);
  renderProcesses(snapshot);
  const updated = new Date(snapshot.generatedAt);
  elements.lastUpdated.textContent = `Last updated ${updated.toLocaleTimeString()}`;
}

async function loadSnapshot() {
  try {
    const response = await fetch("/api/snapshot", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Snapshot request failed with ${response.status}`);
    }
    const snapshot = await response.json();
    renderSnapshot(snapshot);
  } catch (error) {
    showToast(error.message, "error");
  }
}

function scheduleRefresh() {
  clearInterval(state.timer);
  if (!state.autoRefresh) {
    return;
  }
  state.timer = window.setInterval(loadSnapshot, 5000);
}

elements.refreshButton.addEventListener("click", loadSnapshot);
elements.interpretButton.addEventListener("click", runInterpretation);
elements.autoRefreshToggle.addEventListener("change", (event) => {
  state.autoRefresh = event.target.checked;
  scheduleRefresh();
});
elements.searchInput.addEventListener("input", (event) => {
  state.search = event.target.value.trim();
  if (state.snapshot) {
    renderMetricPie("rss", state.snapshot);
    renderMetricPie("footprint", state.snapshot);
    renderProcesses(state.snapshot);
  }
});
elements.memoryFilter.addEventListener("change", (event) => {
  state.minimumMemoryMb = Number(event.target.value);
  if (state.snapshot) {
    renderMetricPie("rss", state.snapshot);
    renderMetricPie("footprint", state.snapshot);
    renderProcesses(state.snapshot);
  }
});

scheduleRefresh();
loadSnapshot();
