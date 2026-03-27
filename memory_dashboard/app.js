const state = {
  autoRefresh: true,
  snapshot: null,
  timer: null,
  search: "",
  minimumRssMb: 0,
  pendingPids: new Set(),
  interpretationPending: false,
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
  processPieChart: document.getElementById("process-pie-chart"),
  processPieLegend: document.getElementById("process-pie-legend"),
  processPieSummary: document.getElementById("process-pie-summary"),
  processPieTotal: document.getElementById("process-pie-total"),
  processTableBody: document.getElementById("process-table-body"),
  searchInput: document.getElementById("search-input"),
  rssFilter: document.getElementById("rss-filter"),
  interpretButton: document.getElementById("interpret-button"),
  interpretMeta: document.getElementById("interpret-meta"),
  interpretationOutput: document.getElementById("interpretation-output"),
  toast: document.getElementById("toast"),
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
      return `
        <article class="app-card">
          <div class="app-card-top">
            <div>
              <div class="app-name">${escapeHtml(group.appName)}</div>
              <div class="app-meta">${group.count} proc · ${group.killableCount} killable · CPU ${formatPercent(group.cpuPercent)}</div>
            </div>
            <div class="app-name">${formatBytes(group.rssBytes)}</div>
          </div>
          <div class="app-bar">
            <div class="app-bar-fill" style="width:${Math.max(group.memoryPercent, 2)}%"></div>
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
    const matchesSize = process.rssBytes >= state.minimumRssMb * 1024 * 1024;
    return matchesSearch && matchesSize;
  });
}

function renderProcessPie(snapshot) {
  const rows = filteredProcesses(snapshot);
  if (!rows.length) {
    elements.processPieChart.style.setProperty(
      "--chart-fill",
      "conic-gradient(from -90deg, rgba(255, 255, 255, 0.12) 0deg 360deg)"
    );
    elements.processPieTotal.textContent = "0 B";
    elements.processPieSummary.textContent = "No visible processes match the current filters.";
    elements.processPieLegend.innerHTML =
      '<div class="process-pie-empty">Adjust the filters to draw the memory distribution pie.</div>';
    return;
  }

  const totalBytes = rows.reduce((sum, process) => sum + process.rssBytes, 0);
  let currentAngle = 0;
  const slices = rows.map((process, index) => {
    const share = totalBytes ? process.rssBytes / totalBytes : 0;
    const start = currentAngle;
    const angle = share * 360;
    currentAngle += angle;
    return {
      ...process,
      share,
      color: processColor(index),
      start,
      end: currentAngle,
    };
  });

  const gradient = slices
    .map((slice) => `${slice.color} ${slice.start}deg ${Math.max(slice.end, slice.start + 0.5)}deg`)
    .join(", ");

  elements.processPieChart.style.setProperty("--chart-fill", `conic-gradient(from -90deg, ${gradient})`);
  elements.processPieTotal.textContent = formatBytes(totalBytes);
  elements.processPieSummary.textContent =
    `Showing ${rows.length} visible processes · largest slice ${rows[0].appName} (${formatPercent(
      rows[0].rssBytes / totalBytes * 100
    )}).`;
  elements.processPieLegend.innerHTML = slices
    .map((slice) => {
      return `
        <article class="process-pie-item">
          <span class="process-pie-swatch" style="background:${slice.color}"></span>
          <div>
            <span class="process-pie-name">${escapeHtml(slice.appName)} · pid ${slice.pid}</span>
            <span class="process-pie-meta">${escapeHtml(slice.ucomm)}</span>
          </div>
          <div class="process-pie-value">
            <span class="process-pie-rss">${formatBytes(slice.rssBytes)}</span>
            <span class="process-pie-share">${formatPercent(slice.share * 100)}</span>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderProcesses(snapshot) {
  const rows = filteredProcesses(snapshot);
  if (!rows.length) {
    elements.processTableBody.innerHTML = `
      <tr>
        <td colspan="6"><span class="meta-text">No processes match the current filters.</span></td>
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
  renderProcessPie(snapshot);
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
    renderProcessPie(state.snapshot);
    renderProcesses(state.snapshot);
  }
});
elements.rssFilter.addEventListener("change", (event) => {
  state.minimumRssMb = Number(event.target.value);
  if (state.snapshot) {
    renderProcessPie(state.snapshot);
    renderProcesses(state.snapshot);
  }
});

scheduleRefresh();
loadSnapshot();
