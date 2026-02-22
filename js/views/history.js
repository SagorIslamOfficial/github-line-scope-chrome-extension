import { HISTORY_PAGE_SIZE } from "../constants.js";
import {
  formatNumber,
  formatMonthDay,
  formatRelativeTime,
  formatSessionDateTime,
  formatSignedNumber,
  normalizeRepoKey,
  toHistoryCsv,
  downloadTextFile,
} from "../utils.js";
import { buildExportFilename } from "../export-utils.js";
import { getAnalysisHistoryEntries } from "../storage.js";

// ─── History View ─────────────────────────────────────────────
// ctx: { getHistoryKey(), requestDriveSyncStatus() }
export function initHistoryView(ctx) {
  const historyTrendBars = document.getElementById("historyTrendBars");
  const historyTrendLabelLeft = document.getElementById(
    "historyTrendLabelLeft",
  );
  const historyTrendLabelCenter = document.getElementById(
    "historyTrendLabelCenter",
  );
  const historyTrendLabelRight = document.getElementById(
    "historyTrendLabelRight",
  );
  const historySessionsList = document.getElementById("historySessionsList");
  const historyLoadMoreBtn = document.getElementById("historyLoadMoreBtn");
  const historyRepoName = document.getElementById("historyRepoName");
  const historyBranch = document.getElementById("historyBranch");
  const historyTotalGrowth = document.getElementById("historyTotalGrowth");
  const historyTotalGrowthMeta = document.getElementById(
    "historyTotalGrowthMeta",
  );
  const historyLastScanDate = document.getElementById("historyLastScanDate");
  const historyLastScanMeta = document.getElementById("historyLastScanMeta");
  const historyAvgChange = document.getElementById("historyAvgChange");
  const historyAvgChangeMeta = document.getElementById("historyAvgChangeMeta");
  const historyRangeButtons = document.getElementById("historyRangeButtons");
  const historyExportCsvBtn = document.getElementById("historyExportCsv");

  let historyRange = "1M";
  let historyVisibleCount = HISTORY_PAGE_SIZE;
  let currentRepoHistoryEntries = [];

  // ─── Helpers ─────────────────────────────────────────────────
  function getRangeWindowDays(range) {
    if (range === "1M") return 30;
    if (range === "3M") return 90;
    if (range === "1Y") return 365;
    return 0;
  }

  function filterEntriesByRange(entries, range) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const windowDays = getRangeWindowDays(range);
    if (!windowDays) return [...entries];
    const latestTs = new Date(entries[0].analyzedAt).getTime();
    const minTs = latestTs - windowDays * 24 * 60 * 60 * 1000;
    return entries.filter(
      (entry) => new Date(entry.analyzedAt).getTime() >= minTs,
    );
  }

  function buildTrendPoints(entries, maxBars = 7) {
    const asc = [...entries].sort(
      (a, b) => new Date(a.analyzedAt) - new Date(b.analyzedAt),
    );
    if (asc.length <= maxBars) return asc;
    const points = [];
    const step = (asc.length - 1) / (maxBars - 1);
    const usedIndexes = new Set();
    for (let i = 0; i < maxBars; i++) {
      const idx = Math.round(i * step);
      if (usedIndexes.has(idx)) continue;
      usedIndexes.add(idx);
      points.push(asc[idx]);
    }
    return points.length === 0 ? asc.slice(-maxBars) : points;
  }

  function setMetaTone(element, value) {
    if (!element) return;
    element.classList.remove("positive", "negative");
    if (value > 0) element.classList.add("positive");
    if (value < 0) element.classList.add("negative");
  }

  // ─── Render Functions ─────────────────────────────────────────
  function renderHistoryTrend(entries) {
    if (!historyTrendBars) return;
    historyTrendBars.innerHTML = "";

    if (!entries.length) {
      for (let i = 0; i < 7; i++) {
        const bar = document.createElement("div");
        bar.className = "history-trend-bar";
        bar.style.height = `${36 + i * 4}%`;
        if (i === 6) bar.classList.add("latest");
        historyTrendBars.appendChild(bar);
      }
      if (historyTrendLabelLeft) historyTrendLabelLeft.textContent = "—";
      if (historyTrendLabelCenter) historyTrendLabelCenter.textContent = "—";
      if (historyTrendLabelRight) historyTrendLabelRight.textContent = "—";
      return;
    }

    const points = buildTrendPoints(entries, 7);
    const totals = points.map((item) => Number(item.totalLines || 0));
    const min = Math.min(...totals);
    const max = Math.max(...totals);

    points.forEach((entry, index) => {
      const total = Number(entry.totalLines || 0);
      const ratio = max === min ? 0.6 : (total - min) / Math.max(1, max - min);
      const height = 28 + ratio * 72;
      const bar = document.createElement("div");
      bar.className = "history-trend-bar";
      if (index === points.length - 1) bar.classList.add("latest");
      bar.style.height = `${height.toFixed(1)}%`;
      historyTrendBars.appendChild(bar);
    });

    const first = points[0];
    const mid = points[Math.floor(points.length / 2)];
    const last = points[points.length - 1];
    if (historyTrendLabelLeft)
      historyTrendLabelLeft.textContent = formatMonthDay(
        first?.analyzedAt,
      ).toUpperCase();
    if (historyTrendLabelCenter)
      historyTrendLabelCenter.textContent = formatMonthDay(
        mid?.analyzedAt,
      ).toUpperCase();
    if (historyTrendLabelRight)
      historyTrendLabelRight.textContent = formatMonthDay(
        last?.analyzedAt,
      ).toUpperCase();
  }

  function renderHistorySummary(entries) {
    if (!entries.length) {
      if (historyRepoName) historyRepoName.textContent = "No history yet";
      if (historyBranch) historyBranch.textContent = "—";
      if (historyTotalGrowth) historyTotalGrowth.textContent = "0%";
      if (historyTotalGrowthMeta)
        historyTotalGrowthMeta.textContent = "Run at least one analysis";
      if (historyLastScanDate) historyLastScanDate.textContent = "—";
      if (historyLastScanMeta) historyLastScanMeta.textContent = "No scans yet";
      if (historyAvgChange) historyAvgChange.textContent = "0";
      if (historyAvgChangeMeta) historyAvgChangeMeta.textContent = "Stable";
      setMetaTone(historyTotalGrowth, 0);
      setMetaTone(historyTotalGrowthMeta, 0);
      setMetaTone(historyAvgChange, 0);
      return;
    }

    const latest = entries[0];
    const oldest = entries[entries.length - 1];
    const latestLines = Number(latest.totalLines || 0);
    const oldestLines = Number(oldest.totalLines || 0);
    const growthPct =
      oldestLines > 0 ? ((latestLines - oldestLines) / oldestLines) * 100 : 0;

    if (historyRepoName)
      historyRepoName.textContent = latest.repoName || latest.repoPath || "—";
    if (historyBranch) historyBranch.textContent = latest.branch || "main";
    if (historyTotalGrowth)
      historyTotalGrowth.textContent = `${growthPct >= 0 ? "+" : ""}${growthPct.toFixed(1)}%`;
    setMetaTone(historyTotalGrowth, growthPct);

    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    const latestTs = new Date(latest.analyzedAt).getTime();
    const ref30 =
      entries.find(
        (e) => latestTs - new Date(e.analyzedAt).getTime() >= thirtyDaysMs,
      ) || oldest;
    const ref30Lines = Number(ref30.totalLines || 0);
    const delta30Pct =
      ref30Lines > 0 ? ((latestLines - ref30Lines) / ref30Lines) * 100 : 0;
    if (historyTotalGrowthMeta) {
      historyTotalGrowthMeta.textContent = `${delta30Pct >= 0 ? "+" : ""}${delta30Pct.toFixed(1)}% (30d)`;
      setMetaTone(historyTotalGrowthMeta, delta30Pct);
    }

    if (historyLastScanDate)
      historyLastScanDate.textContent = formatMonthDay(latest.analyzedAt);
    if (historyLastScanMeta)
      historyLastScanMeta.textContent = formatRelativeTime(latest.analyzedAt);

    let avgDelta = 0;
    if (entries.length > 1) {
      const deltas = [];
      for (let i = 0; i < entries.length - 1; i++) {
        const newer = Number(entries[i].totalLines || 0);
        const older = Number(entries[i + 1].totalLines || 0);
        deltas.push(newer - older);
      }
      avgDelta = deltas.reduce((s, v) => s + v, 0) / Math.max(1, deltas.length);
    }
    if (historyAvgChange)
      historyAvgChange.textContent = formatSignedNumber(avgDelta);
    if (historyAvgChangeMeta) {
      if (avgDelta > 0) historyAvgChangeMeta.textContent = "Steady Increase";
      else if (avgDelta < 0) historyAvgChangeMeta.textContent = "Net Decline";
      else historyAvgChangeMeta.textContent = "Stable";
    }
    setMetaTone(historyAvgChange, avgDelta);
  }

  function renderHistorySessions(entries) {
    if (!historySessionsList || !historyLoadMoreBtn) return;
    historySessionsList.innerHTML = "";

    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "empty-mini";
      empty.textContent =
        "No scan sessions yet. Run an analysis to start tracking growth.";
      historySessionsList.appendChild(empty);
      historyLoadMoreBtn.classList.add("hidden");
      return;
    }

    const visible = entries.slice(0, historyVisibleCount);
    for (let i = 0; i < visible.length; i++) {
      const entry = visible[i];
      const next = entries[i + 1];
      const delta = next
        ? Number(entry.totalLines || 0) - Number(next.totalLines || 0)
        : 0;
      const item = document.createElement("article");
      item.className = "history-session-item";
      const deltaClass = delta > 0 ? "positive" : delta < 0 ? "negative" : "";
      item.innerHTML = `
        <div class="history-session-icon">
          <svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true">
            <use href="#i-chart-bars"></use>
          </svg>
        </div>
        <div>
          <p class="history-session-primary">${formatSessionDateTime(entry.analyzedAt)}</p>
          <p class="history-session-secondary">${formatNumber(entry.totalLines)} total lines</p>
        </div>
        <div class="history-session-delta ${deltaClass}">
          ${formatSignedNumber(delta)}
          <span>delta</span>
        </div>
      `;
      historySessionsList.appendChild(item);
    }

    historyLoadMoreBtn.classList.toggle(
      "hidden",
      entries.length <= historyVisibleCount,
    );
  }

  function renderHistoryRangeButtons() {
    if (!historyRangeButtons) return;
    historyRangeButtons
      .querySelectorAll(".history-range-btn")
      .forEach((button) => {
        button.classList.toggle(
          "active",
          button.dataset.range === historyRange,
        );
      });
  }

  async function renderHistoryViewData({
    resetVisible = false,
    resetRange = false,
  } = {}) {
    if (resetRange) historyRange = "1M";
    const allEntries = await getAnalysisHistoryEntries();
    const repoKey = ctx.getHistoryKey();
    currentRepoHistoryEntries = allEntries
      .filter(
        (entry) => !repoKey || normalizeRepoKey(entry.repoPath) === repoKey,
      )
      .sort((a, b) => new Date(b.analyzedAt) - new Date(a.analyzedAt));

    if (resetVisible) historyVisibleCount = HISTORY_PAGE_SIZE;

    renderHistorySummary(currentRepoHistoryEntries);
    const rangeEntries = filterEntriesByRange(
      currentRepoHistoryEntries,
      historyRange,
    );
    renderHistoryTrend(
      rangeEntries.length ? rangeEntries : currentRepoHistoryEntries,
    );
    renderHistorySessions(currentRepoHistoryEntries);
    renderHistoryRangeButtons();
  }

  // ─── Event Listeners ─────────────────────────────────────────
  historyRangeButtons?.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const button = target.closest(".history-range-btn");
    if (!button) return;
    const nextRange = button.dataset.range;
    if (!nextRange || nextRange === historyRange) return;
    historyRange = nextRange;
    renderHistoryViewData();
  });

  historyLoadMoreBtn?.addEventListener("click", () => {
    historyVisibleCount += HISTORY_PAGE_SIZE;
    renderHistorySessions(currentRepoHistoryEntries);
  });

  historyExportCsvBtn?.addEventListener("click", () => {
    if (!currentRepoHistoryEntries.length) return;
    const repoName =
      currentRepoHistoryEntries[0]?.repoName ||
      ctx.getHistoryKey() ||
      "history";
    const file = buildExportFilename(`${repoName}-history`, "csv");
    downloadTextFile(
      file,
      toHistoryCsv(currentRepoHistoryEntries),
      "text/csv;charset=utf-8",
    );
    const original = historyExportCsvBtn.textContent;
    historyExportCsvBtn.textContent = "Exported";
    setTimeout(() => {
      if (historyExportCsvBtn.textContent === "Exported") {
        historyExportCsvBtn.textContent = original || "Export CSV";
      }
    }, 1400);
  });

  return { renderHistoryViewData };
}
