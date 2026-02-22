// ─── Imports: Constants ────────────────────────────────────────
import {
  COMPARE_TARGET_REPO_KEY,
  DRIVE_SYNC_POLL_MIN_MS,
  HISTORY_PAGE_SIZE,
  EXPLORER_CHILD_FILE_LIMIT,
  PRESET_RULE_PACKS,
} from "./constants.js";

// ─── Imports: Utilities ────────────────────────────────────────
import {
  normalizeFilters,
  normalizeSettingsFilterPreferences,
  buildFiltersFromSettingsPreferences,
  formatNumber,
  formatCompactNumber,
  formatMonthDay,
  formatSessionDateTime,
  formatRelativeTime,
  formatSignedNumber,
  formatSavedTimeLabel,
  toPercent,
  applyUiTheme,
  getLangColor,
  getLanguageShareRows,
  parseRepoInput,
  normalizeRepoKey,
  normalizePathForTree,
  unique,
  buildExplorerTree,
  getFolderNodeByPath,
  getExplorerFolderEntries,
  filterExplorerFiles,
  parseGitignoreToFilters,
  toHistoryCsv,
  copyTextToClipboard,
  downloadBlobFile,
  downloadTextFile,
} from "./utils.js";

// ─── Imports: Storage ──────────────────────────────────────────
import {
  loadFromCache,
  saveToCache,
  loadFromCacheForBranch,
  saveToCacheForBranch,
  getAnalysisFilters,
  saveAnalysisFilters,
  getRepoProfileFilters,
  saveRepoProfileFilters,
  deleteRepoProfileFilters,
  getSavedBranchCompareSelection,
  saveBranchCompareSelection,
  getEffectiveFiltersForRepo,
  getToken,
  saveToken,
  getSettingsFilterPreferences,
  saveSettingsFilterPreferences,
  getAnalysisHistoryEntries,
  recordAnalysisHistoryEntry,
} from "./storage.js";

// ─── Imports: API ──────────────────────────────────────────────
import {
  fetchRootGitignore,
  fetchRepoBranches,
  fetchRepoBranchCompare,
  analyzeRepo,
} from "./api.js";

// ─── Imports: Export Utilities ──────────────────────────────────
import {
  buildAnalysisCsv,
  buildExportFilename,
  buildAnalysisPdfBlob,
  formatBadgeLocValue,
  buildReadmeBadgeMarkdown,
} from "./export-utils.js";

// ─── Imports: View Modules ────────────────────────────────────────
import { initHistoryView } from "./views/history.js";
import { initExplorerView } from "./views/explorer.js";
import { initCompareView } from "./views/compare.js";
import { initExportView } from "./views/export.js";
import { initDriveSyncView } from "./views/drive-sync.js";
import { initSettingsView } from "./views/settings.js";

// ─── Module-Level Mutable State ────────────────────────────────
let currentRepoPath = null;
let latestAnalysisData = null;
let analysisPollTimer = null;
const ANALYSIS_POLL_INTERVAL_MS = 1200;
let onAnalysisCompleted = null;

// ─── App-Level Helpers ─────────────────────────────────────────
function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, number));
}

function truncatePath(path, maxLength = 34) {
  const raw = String(path || "").trim();
  if (!raw) return "—";
  if (raw.length <= maxLength) return raw;
  const head = Math.ceil((maxLength - 3) / 2);
  const tail = Math.floor((maxLength - 3) / 2);
  return `${raw.slice(0, head)}...${raw.slice(raw.length - tail)}`;
}

function setScanProgress(percent, status = "READY", filePath = "") {
  const pct = clampPercent(percent);
  const percentEl = document.getElementById("scanPercent");
  const statusEl = document.getElementById("scanStatus");
  const fileEl = document.getElementById("processingFile");
  const barEl = document.getElementById("progressBarValue");

  if (percentEl) percentEl.textContent = `${Math.round(pct)}%`;
  if (statusEl) statusEl.textContent = String(status || "READY").toUpperCase();
  if (fileEl) fileEl.textContent = truncatePath(filePath);

  if (barEl) {
    barEl.style.width = `${pct}%`;
  }
}

function renderResults(data, fromCache = false) {
  const {
    repoInfo = {},
    totalLines = 0,
    totalCode = 0,
    totalComments = 0,
    totalBlank = 0,
    langMetrics = {},
    langBytes = {},
    fileResults = [],
    analyzedAt,
    filesAnalyzed = 0,
    filesInTree = filesAnalyzed,
    filesExcluded = Math.max(0, filesInTree - filesAnalyzed),
    applyExcludesUsed = false,
  } = data || {};

  document.getElementById("repoName").textContent = repoInfo.full_name || "—";
  document.getElementById("repoDescription").textContent =
    repoInfo.description || "No description";
  document.getElementById("repoStars").textContent =
    `⭐ ${formatNumber(repoInfo.stargazers_count || 0)}`;
  document.getElementById("repoForks").textContent =
    `🍴 ${formatNumber(repoInfo.forks_count || 0)}`;
  document.getElementById("repoLang").textContent =
    `💻 ${repoInfo.language || "—"}`;

  document.getElementById("totalLines").textContent = formatNumber(totalLines);
  document.getElementById("codeLines").textContent = formatNumber(totalCode);
  document.getElementById("commentLines").textContent =
    formatNumber(totalComments);
  document.getElementById("blankLines").textContent = formatNumber(totalBlank);

  const totalLineCount = Number(totalLines || 0);
  const codePct =
    totalLineCount > 0
      ? Math.round((Number(totalCode) / totalLineCount) * 100)
      : 0;
  const commentPct =
    totalLineCount > 0
      ? Math.round((Number(totalComments) / totalLineCount) * 100)
      : 0;
  const blankPct =
    totalLineCount > 0
      ? Math.round((Number(totalBlank) / totalLineCount) * 100)
      : 0;

  const totalMetaEl = document.getElementById("totalLinesMeta");
  const codeMetaEl = document.getElementById("codeLinesMeta");
  const commentMetaEl = document.getElementById("commentLinesMeta");
  const blankMetaEl = document.getElementById("blankLinesMeta");

  if (totalMetaEl) {
    totalMetaEl.textContent =
      filesAnalyzed > 0
        ? `+${formatNumber(filesAnalyzed)} files analyzed`
        : "No files analyzed";
  }
  if (codeMetaEl) codeMetaEl.textContent = `${codePct}% of total`;
  if (commentMetaEl) commentMetaEl.textContent = `${commentPct}% density`;
  if (blankMetaEl) blankMetaEl.textContent = `${blankPct}% spacing`;

  const metricsEntries = Object.entries(langMetrics || {})
    .map(([lang, metrics]) => [lang, Number(metrics?.total || 0)])
    .filter(([, lines]) => lines > 0);
  const fallbackEntries = Object.entries(langBytes || {})
    .map(([lang, bytes]) => [lang, Number(bytes || 0)])
    .filter(([, lines]) => lines > 0);
  const langEntries =
    metricsEntries.length > 0 ? metricsEntries : fallbackEntries;

  const langTotal = langEntries.reduce((sum, [, value]) => sum + value, 0);
  const sortedLangs = [...langEntries].sort((a, b) => b[1] - a[1]).slice(0, 8);

  const languageCountEl = document.getElementById("languageCount");
  if (languageCountEl) {
    const displayedLanguages = sortedLangs.length;
    languageCountEl.textContent = `${displayedLanguages} ${
      displayedLanguages === 1 ? "Language" : "Languages"
    }`;
  }

  const langContainer = document.getElementById("languageBreakdown");
  langContainer.innerHTML = "";
  if (sortedLangs.length === 0) {
    const emptyLangs = document.createElement("div");
    emptyLangs.className = "empty-mini";
    emptyLangs.textContent =
      applyExcludesUsed && filesInTree > 0
        ? "No language data matched the current exclusion rules."
        : "No language data available.";
    langContainer.appendChild(emptyLangs);
  } else {
    for (const [lang, lineCount] of sortedLangs) {
      const percentage = langTotal > 0 ? (lineCount / langTotal) * 100 : 0;
      const percentageLabel = `${Math.round(percentage)}%`;
      const color = getLangColor(lang);

      const item = document.createElement("div");
      item.className = "lang-item";
      item.innerHTML = `
        <div class="lang-row">
          <div class="lang-name">
            <span class="lang-dot" style="background:${color}"></span>
            <span>${lang}</span>
          </div>
          <span class="lang-value">${formatNumber(lineCount)} (${percentageLabel})</span>
        </div>
        <div class="lang-bar-container">
          <div class="lang-bar" style="width:${percentage.toFixed(2)}%;--bar-color:${color}"></div>
        </div>
      `;
      langContainer.appendChild(item);
    }
  }

  const fileContainer = document.getElementById("fileMetrics");
  fileContainer.innerHTML = "";
  for (const file of fileResults.slice(0, 10)) {
    const row = document.createElement("div");
    row.textContent = `${file.path} — ${formatNumber(file.total)} lines`;
    fileContainer.appendChild(row);
  }

  const cacheNotice = document.getElementById("cacheNotice");
  if (fromCache) cacheNotice.classList.remove("hidden");
  else cacheNotice.classList.add("hidden");

  const dt = analyzedAt ? new Date(analyzedAt) : new Date();
  const modeText = applyExcludesUsed
    ? `Analyzed ${filesAnalyzed}/${filesInTree} files (${filesExcluded} excluded)`
    : `Analyzed ${filesAnalyzed}/${filesInTree} files (full scan)`;
  document.getElementById("analysisTime").textContent =
    `${modeText} · ${dt.toLocaleString()}`;

  setScanProgress(
    100,
    fromCache ? "CACHED" : "COMPLETE",
    "Repository scan complete",
  );
  document.getElementById("emptyState").classList.add("hidden");
  document.getElementById("resultsSection").classList.remove("hidden");
}

function showError(msg) {
  const el = document.getElementById("errorMsg");
  el.textContent = msg;
  el.classList.remove("hidden");
  setScanProgress(0, "ERROR", "");
}

function hideError() {
  document.getElementById("errorMsg").classList.add("hidden");
}

function setLoading(yes) {
  const btn = document.getElementById("analyzeBtn");
  const text = btn.querySelector(".btn-text");
  const loader = btn.querySelector(".btn-loader");
  btn.disabled = yes;
  text.classList.toggle("hidden", yes);
  loader.classList.toggle("hidden", !yes);
}

function toUserFacingErrorMessage(error, tokenProvided = false) {
  if (!error) return "Unexpected error.";

  if (error.code === "TOKEN_FORMAT_INVALID") {
    return "GitHub token format is invalid. Re-paste a valid token in ⚙ Settings.";
  }
  if (error.code === "TOKEN_INVALID") {
    return "GitHub token is invalid or expired. Update it in ⚙ Settings.";
  }
  if (error.code === "NOT_FOUND_OR_NO_ACCESS") {
    if (!tokenProvided) {
      return "Repository not found. If this is a private repository, add a GitHub token in ⚙ Settings (with repo access).";
    }
    return "Repository not found, or your token does not have access to this private repository.";
  }
  if (error.code === "FORBIDDEN") {
    if (tokenProvided) {
      return "Token does not have required permission to access this repository. Update token scopes/access in ⚙ Settings.";
    }
    return "GitHub denied access. Add a GitHub token in ⚙ Settings.";
  }
  if (error.code === "NETWORK_ERROR") {
    return "Unable to reach GitHub right now. Check your internet/VPN/firewall, then try again.";
  }
  if (error.code === "RATE_LIMIT") {
    return "GitHub API rate limit reached. Try again later, or use a token to increase limits.";
  }
  if (error.code === "ANALYSIS_INTERRUPTED") {
    return "Background analysis was interrupted before completion. Run Analyze again.";
  }
  if (error.code === "CACHE_EXPIRED") {
    return "Saved analysis expired. Run Analyze to generate fresh results.";
  }
  if (error.code === "INVALID_REPO_FORMAT") {
    return "Invalid repository format. Use owner/repo or a GitHub URL.";
  }
  if (error.code === "TREE_TRUNCATED") {
    return "GitHub truncated the repository tree response. Full no-skip analysis cannot be completed with this API response.";
  }
  if (
    error.code === "FILE_FETCH_FAILED" ||
    error.code === "FILE_DECODE_FAILED" ||
    error.code === "FILE_CONTENT_MISSING"
  ) {
    return (
      error.message || "A file could not be analyzed. No files were skipped."
    );
  }
  if (
    /receiving end does not exist|extension context invalidated/i.test(
      error.message || "",
    )
  ) {
    return "Extension service worker reloaded. Close and reopen the popup, then try again.";
  }
  return error.message || "Unexpected error.";
}

function setExcludeModeStatus(filters) {
  const modeEl = document.getElementById("excludeModeStatus");
  if (!modeEl) return;

  if (filters.applyExcludes) {
    modeEl.textContent = `Excludes on · ${filters.excludeExtensions.length} ext · ${filters.excludePaths.length} path`;
    modeEl.classList.add("active");
  } else {
    modeEl.textContent = "Full scan mode";
    modeEl.classList.remove("active");
  }
}

function renderFilterSettings(filters, options = {}) {
  const { updateStatus = true } = options;
  const normalized = normalizeFilters(filters);
  const applyEl = document.getElementById("applyExcludes");
  const extEl = document.getElementById("excludeExtensions");
  const pathEl = document.getElementById("excludePaths");
  const statusEl = document.getElementById("filterStatus");

  if (applyEl) applyEl.checked = normalized.applyExcludes;
  if (extEl) extEl.value = normalized.excludeExtensions.join(", ");
  if (pathEl) pathEl.value = normalized.excludePaths.join("\n");
  if (statusEl && updateStatus) {
    statusEl.textContent = normalized.applyExcludes
      ? "Filtered scan mode is active."
      : "Full scan mode is active.";
    statusEl.style.color = "var(--text-muted)";
  }

  setExcludeModeStatus(normalized);
}

function stopAnalysisPolling() {
  if (analysisPollTimer) {
    clearTimeout(analysisPollTimer);
    analysisPollTimer = null;
  }
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function toBackgroundError(raw) {
  const err = new Error(raw?.message || "Background analysis failed.");
  if (raw?.code) err.code = raw.code;
  if (raw?.status !== undefined) err.status = raw.status;
  return err;
}

function renderRunningStatus(state) {
  const progress = state?.progress || {};
  const total = Number(progress.total || 0);
  const processed = Number(progress.processed || 0);
  const currentFile = String(progress.currentFile || "");
  const percent = total > 0 ? (processed / total) * 100 : 0;
  setScanProgress(percent, "SCANNING", currentFile);

  const text =
    total > 0
      ? `Analyzing ${processed}/${total} files`
      : "Preparing repository analysis...";
  document.getElementById("analysisTime").textContent = text;
}

function applyCompletedAnalysisState(state, data) {
  if (!data) {
    throw toBackgroundError({
      code: "CACHE_EXPIRED",
      message: "Saved analysis expired. Please run analyze again.",
    });
  }

  latestAnalysisData = data;
  renderResults(data, Boolean(state?.fromCache));
  recordAnalysisHistoryEntry(data)
    .then((entries) => {
      if (typeof onAnalysisCompleted === "function") {
        onAnalysisCompleted(data, entries || []);
      }
    })
    .catch(() => {
      if (typeof onAnalysisCompleted === "function") {
        onAnalysisCompleted(data, []);
      }
    });
}

async function pollAnalysisState(repoPath) {
  if (!repoPath || repoPath !== currentRepoPath) return;

  try {
    const response = await sendRuntimeMessage({
      type: "GET_ANALYSIS_STATE",
      repoPath,
    });
    if (!response?.ok) throw toBackgroundError(response?.error);

    const state = response.state;
    if (!state) {
      setLoading(false);
      stopAnalysisPolling();
      return;
    }

    if (state.status === "running") {
      renderRunningStatus(state);
      analysisPollTimer = setTimeout(
        () => pollAnalysisState(repoPath),
        ANALYSIS_POLL_INTERVAL_MS,
      );
      return;
    }

    stopAnalysisPolling();

    if (state.status === "completed") {
      applyCompletedAnalysisState(state, response.data);
      hideError();
      setLoading(false);
      return;
    }

    if (state.status === "error") {
      throw toBackgroundError(state);
    }

    setLoading(false);
  } catch (err) {
    stopAnalysisPolling();
    setLoading(false);
    const tokenProvided = Boolean((await getToken()).trim());
    showError(`❌ ${toUserFacingErrorMessage(err, tokenProvided)}`);
    document.getElementById("resultsSection").classList.add("hidden");
    document.getElementById("emptyState").classList.remove("hidden");
  }
}

async function runAnalysis(repoPath, forceRefresh = false) {
  hideError();
  setLoading(true);
  stopAnalysisPolling();
  currentRepoPath = repoPath;
  setScanProgress(0, "SCANNING", "Starting scan");
  document.getElementById("emptyState").classList.add("hidden");

  try {
    const effective = await getEffectiveFiltersForRepo(repoPath);
    const token = (await getToken()).trim();
    const response = await sendRuntimeMessage({
      type: "START_ANALYSIS",
      repoPath,
      token,
      filters: effective.filters,
      forceRefresh,
    });
    if (!response?.ok) throw toBackgroundError(response?.error);

    const state = response.state;
    if (!state) {
      throw toBackgroundError({
        code: "ANALYSIS_START_FAILED",
        message: "Unable to start analysis in background.",
      });
    }

    if (state.status === "completed") {
      applyCompletedAnalysisState(state, response.data);
      setLoading(false);
      return;
    }

    if (state.status === "running") {
      renderRunningStatus(state);
      analysisPollTimer = setTimeout(
        () => pollAnalysisState(repoPath),
        ANALYSIS_POLL_INTERVAL_MS,
      );
      return;
    }

    if (state.status === "error") {
      throw toBackgroundError(state);
    }

    throw toBackgroundError({
      code: "ANALYSIS_UNKNOWN_STATE",
      message: "Unexpected analysis state from background worker.",
    });
  } catch (err) {
    stopAnalysisPolling();
    setLoading(false);
    const tokenProvided = Boolean((await getToken()).trim());
    showError(`❌ ${toUserFacingErrorMessage(err, tokenProvided)}`);
    document.getElementById("resultsSection").classList.add("hidden");
    document.getElementById("emptyState").classList.remove("hidden");
  }
}

// ─── DOMContentLoaded ──────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  // ── Core DOM Elements ─────────────────────────────────────────
  const input = document.getElementById("repoInput");
  const analyzeBtn = document.getElementById("analyzeBtn");
  const applyExcludesInput = document.getElementById("applyExcludes");
  const excludeExtensionsInput = document.getElementById("excludeExtensions");
  const excludePathsInput = document.getElementById("excludePaths");
  const settingsPanel = document.getElementById("settingsPanel");
  const settingsBackBtn = document.getElementById("settingsBack");
  const profileScopeSelect = document.getElementById("profileScope");
  const filterStatus = document.getElementById("filterStatus");
  const exportJsonBtn = document.getElementById("exportJson");
  const exportCsvBtn = document.getElementById("exportCsv");
  const exportStatus = document.getElementById("exportStatus");
  const exportViewStatus = document.getElementById("exportViewStatus");
  const mainHeader = document.getElementById("mainHeader");
  const scanPanel = document.getElementById("scanPanel");
  const ctaWrap = document.getElementById("ctaWrap");
  const resultsSection = document.getElementById("resultsSection");
  const emptyState = document.getElementById("emptyState");
  const errorMsg = document.getElementById("errorMsg");
  const historyView = document.getElementById("historyView");
  const historyBackBtn = document.getElementById("historyBackBtn");
  const historyRefreshBtn = document.getElementById("historyRefreshBtn");
  const navStats = document.getElementById("navStats");
  const navHistory = document.getElementById("navHistory");
  const navTrends = document.getElementById("navTrends");
  const navCompare = document.getElementById("navCompare");
  const navExport = document.getElementById("navExport");
  const explorerView = document.getElementById("explorerView");
  const explorerBackBtn = document.getElementById("explorerBackBtn");
  const compareView = document.getElementById("compareView");
  const compareBackBtn = document.getElementById("compareBackBtn");
  const exportView = document.getElementById("exportView");
  const exportBackBtn = document.getElementById("exportBackBtn");
  const exportDoneBtn = document.getElementById("exportDoneBtn");
  const container = document.querySelector(".container");

  // ── Local App State ───────────────────────────────────────────
  let currentMainView = "stats";

  // ── Shared Context Helpers ────────────────────────────────────
  const getEditorDraftFilters = () =>
    normalizeFilters({
      applyExcludes: applyExcludesInput?.checked,
      excludeExtensions: excludeExtensionsInput?.value || "",
      excludePaths: excludePathsInput?.value || "",
    });

  const getSelectedRepoPath = () => {
    const parsed = parseRepoInput(input.value.trim());
    if (parsed) return parsed;
    if (currentRepoPath) return currentRepoPath;
    return null;
  };

  const setFilterStatus = (message, color = "var(--text-muted)") => {
    if (!filterStatus) return;
    filterStatus.textContent = message;
    filterStatus.style.color = color;
  };

  const setExportStatus = (message, color = "var(--text-muted)") => {
    if (exportStatus) {
      exportStatus.textContent = message;
      exportStatus.style.color = color;
      exportStatus.classList.remove("hidden");
    }
    if (exportViewStatus) {
      exportViewStatus.textContent = message;
      exportViewStatus.style.color = color;
      exportViewStatus.classList.remove("hidden");
    }
    setTimeout(() => {
      if (exportStatus?.textContent === message)
        exportStatus.classList.add("hidden");
      if (exportViewStatus?.textContent === message)
        exportViewStatus.classList.add("hidden");
    }, 2200);
  };

  const getCurrentRepoHistoryKey = () => {
    const fromState = normalizeRepoKey(
      currentRepoPath || latestAnalysisData?.repoInfo?.full_name || "",
    );
    if (fromState) return fromState;
    return normalizeRepoKey(parseRepoInput(input.value.trim()) || "");
  };

  const setNavActive = (view) => {
    navStats?.classList.toggle("active", view === "stats");
    navHistory?.classList.toggle("active", view === "history");
    navTrends?.classList.toggle("active", view === "explorer");
    navCompare?.classList.toggle("active", view === "compare");
    navExport?.classList.toggle("active", view === "export");
  };

  // ── resumeBackgroundAnalysisIfAvailable ───────────────────────
  const resumeBackgroundAnalysisIfAvailable = async () => {
    const repoPath = getSelectedRepoPath();
    if (!repoPath) return;
    try {
      const response = await sendRuntimeMessage({
        type: "GET_ANALYSIS_STATE",
        repoPath,
      });
      if (!response?.ok || !response.state) return;
      currentRepoPath = repoPath;
      if (response.state.status === "completed") {
        applyCompletedAnalysisState(response.state, response.data);
        setLoading(false);
        return;
      }
      if (response.state.status === "running") {
        hideError();
        setLoading(true);
        renderRunningStatus(response.state);
        stopAnalysisPolling();
        analysisPollTimer = setTimeout(
          () => pollAnalysisState(repoPath),
          ANALYSIS_POLL_INTERVAL_MS,
        );
      }
    } catch {
      // ignore background resume failures
    }
  };

  // ── Init View Modules ─────────────────────────────────────────
  const driveSync = initDriveSyncView({
    sendRuntimeMessage,
    toBackgroundError,
    onAfterPull: async () => {
      const lastRepoResult = await new Promise((resolve) =>
        chrome.storage.local.get("lastRepo", resolve),
      );
      const savedRepo = parseRepoInput(lastRepoResult.lastRepo || "");
      if (savedRepo && !parseRepoInput(input.value.trim()))
        input.value = savedRepo;

      const scope = profileScopeSelect?.value || "global";
      const selectedRepo = getSelectedRepoPath();
      let mergedFilters = await getAnalysisFilters();
      if (scope === "repo" && selectedRepo) {
        const repoFilters = await getRepoProfileFilters(selectedRepo);
        if (repoFilters) mergedFilters = repoFilters;
      }
      renderFilterSettings(mergedFilters, { updateStatus: false });
      const mergedPreferences = await getSettingsFilterPreferences();
      settings.renderSettingsPreferencesUi(mergedPreferences);
      settings.syncLegacyFiltersFromSettingsUi();
      await settings.updateProfileScopeHint();

      await resumeBackgroundAnalysisIfAvailable();
      if (latestAnalysisData) {
        explorer.rebuildExplorerTreeFromData(latestAnalysisData, {
          render: currentMainView === "explorer",
        });
      }
      await compare.hydrateCompareDataFromCache();

      if (currentMainView === "history") {
        await history.renderHistoryViewData();
      } else if (currentMainView === "explorer") {
        explorer.renderExplorerViewData();
      } else if (currentMainView === "compare") {
        compare.renderCompareViewData();
        await compare.loadBranchOptionsForCurrentRepo({ silent: true });
      } else if (currentMainView === "export") {
        exportMod.renderExportViewData();
      }
    },
  });

  const history = initHistoryView({
    getHistoryKey: getCurrentRepoHistoryKey,
    requestDriveSyncStatus: driveSync.requestDriveSyncStatus,
  });

  const explorer = initExplorerView();

  const compare = initCompareView({
    getLatestAnalysisData: () => latestAnalysisData,
    getCurrentRepoPath: () => currentRepoPath,
    getInputValue: () => input.value,
    toUserFacingErrorMessage,
  });

  const exportMod = initExportView({
    getLatestAnalysisData: () => latestAnalysisData,
    getCurrentRepoPath: () => currentRepoPath,
    setExportStatus,
  });

  const settings = initSettingsView({
    renderFilterSettings,
    setExcludeModeStatus,
    getEditorDraftFilters,
    getSelectedRepoPath,
    runAnalysis,
    getCurrentRepoPath: () => currentRepoPath,
    setFilterStatus,
    toUserFacingErrorMessage,
  });

  // ── setMainView ───────────────────────────────────────────────
  const setMainView = async (view) => {
    currentMainView = view;
    const isAltView = ["history", "explorer", "compare", "export"].includes(
      view,
    );
    const statsSections = [
      mainHeader,
      scanPanel,
      resultsSection,
      emptyState,
      ctaWrap,
      errorMsg,
    ];

    if (isAltView) {
      container?.classList.toggle("history-mode", view === "history");
      container?.classList.toggle("explorer-mode", view === "explorer");
      container?.classList.toggle("compare-mode", view === "compare");
      container?.classList.toggle("export-mode", view === "export");
      statsSections.forEach((el) => el?.classList.add("forced-hidden"));
      historyView.classList.toggle("hidden", view !== "history");
      explorerView.classList.toggle("hidden", view !== "explorer");
      compareView.classList.toggle("hidden", view !== "compare");
      exportView.classList.toggle("hidden", view !== "export");

      if (view === "history") {
        await history.renderHistoryViewData({
          resetVisible: true,
          resetRange: true,
        });
      } else if (view === "explorer") {
        if (latestAnalysisData && explorer.getTreeTotalFiles() === 0) {
          explorer.rebuildExplorerTreeFromData(latestAnalysisData, {
            render: false,
          });
        }
        explorer.renderExplorerViewData();
      } else if (view === "compare") {
        compare.renderCompareViewData();
        await compare.loadBranchOptionsForCurrentRepo({ silent: true });
      } else {
        exportMod.renderExportViewData();
      }
      setNavActive(view);
      driveSync
        .requestDriveSyncStatus({
          pull: true,
          reason: `view_${view}`,
          minIntervalMs: 5000,
        })
        .catch(() => {});
      return;
    }

    container?.classList.remove(
      "history-mode",
      "explorer-mode",
      "compare-mode",
      "export-mode",
    );
    statsSections.forEach((el) => el?.classList.remove("forced-hidden"));
    historyView.classList.add("hidden");
    explorerView.classList.add("hidden");
    compareView.classList.add("hidden");
    exportView.classList.add("hidden");
    setNavActive("stats");
    driveSync
      .requestDriveSyncStatus({ pull: false, reason: "view_stats" })
      .catch(() => {});
  };

  // ── Initial Data Load ─────────────────────────────────────────
  // Auto-detect repo from the active tab (if opened from a GitHub repo page)
  const [_startupTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });
  const _tabRepo = parseRepoInput(_startupTab?.url || "");

  const lastRepoResult = await new Promise((resolve) =>
    chrome.storage.local.get("lastRepo", resolve),
  );

  if (_tabRepo) {
    // Opened on a GitHub repo page — use it
    input.value = _tabRepo;
    chrome.storage.local.set({ lastRepo: _tabRepo });
  } else if (lastRepoResult.lastRepo) {
    // Opened elsewhere — restore last saved repo
    input.value = lastRepoResult.lastRepo;
  }

  const compareRepoResult = await new Promise((resolve) =>
    chrome.storage.local.get(COMPARE_TARGET_REPO_KEY, resolve),
  );
  const savedCompareRepo = parseRepoInput(
    compareRepoResult[COMPARE_TARGET_REPO_KEY] || "",
  );
  if (savedCompareRepo) {
    const compareRepoInput = document.getElementById("compareRepoInput");
    if (compareRepoInput) compareRepoInput.value = savedCompareRepo;
  }

  const token = await getToken();
  const tokenStatus = document.getElementById("tokenStatus");
  if (token) {
    document.getElementById("githubToken").value = token;
    tokenStatus.textContent = "✅ Token active — 5,000 req/hr limit";
    tokenStatus.style.color = "var(--success)";
  } else {
    tokenStatus.textContent =
      "🌐 Public repos work without token. Private repos require a token.";
    tokenStatus.style.color = "var(--text-muted)";
  }

  const savedFilters = await getAnalysisFilters();
  renderFilterSettings(savedFilters, { updateStatus: false });
  const savedSettingsPreferences =
    await getSettingsFilterPreferences(savedFilters);
  settings.renderSettingsPreferencesUi(savedSettingsPreferences);
  settings.syncLegacyFiltersFromSettingsUi();
  setFilterStatus("Loaded global default profile.");
  if (profileScopeSelect) profileScopeSelect.value = "global";
  await settings.updateProfileScopeHint();

  onAnalysisCompleted = (data) => {
    explorer.rebuildExplorerTreeFromData(data, {
      render: currentMainView === "explorer",
    });
    driveSync
      .requestDriveSyncStatus({
        pull: true,
        reason: "analysis_completed",
        minIntervalMs: 3000,
      })
      .catch(() => {});
    if (currentMainView === "history") {
      history.renderHistoryViewData();
      return;
    }
    if (currentMainView === "compare") {
      compare.renderCompareViewData();
      compare.loadBranchOptionsForCurrentRepo({
        forceRefresh: true,
        silent: true,
      });
      return;
    }
    if (currentMainView === "export") exportMod.renderExportViewData();
  };

  await resumeBackgroundAnalysisIfAvailable();
  // If opened on a GitHub repo page and no cached/running state was restored,
  // auto-trigger the analysis for the detected repo
  if (_tabRepo && !latestAnalysisData) {
    runAnalysis(_tabRepo);
  }
  if (latestAnalysisData) {
    explorer.rebuildExplorerTreeFromData(latestAnalysisData, { render: false });
  }
  await compare.hydrateCompareDataFromCache();
  compare.renderCompareViewData();
  await compare.loadBranchOptionsForCurrentRepo({ silent: true });
  exportMod.renderExportViewData();
  setNavActive("stats");
  await driveSync
    .requestDriveSyncStatus({ pull: true, reason: "popup_open" })
    .catch(() => {});
  await driveSync.loadDriveDebugSync().catch(() => {});

  // ── Event Listeners ───────────────────────────────────────────
  analyzeBtn.addEventListener("click", async () => {
    const raw = input.value.trim();
    let repoPath = raw ? parseRepoInput(raw) : null;
    if (!repoPath && !raw) repoPath = currentRepoPath;
    if (!repoPath && !raw) {
      const last = await new Promise((resolve) =>
        chrome.storage.local.get("lastRepo", resolve),
      );
      repoPath = parseRepoInput(last.lastRepo || "");
    }
    if (!repoPath) {
      showError(
        raw
          ? "Invalid format. Use owner/repo or a GitHub URL."
          : "Set a repository in settings first (owner/repo).",
      );
      return;
    }
    input.value = repoPath;
    chrome.storage.local.set({ lastRepo: repoPath });
    settings.updateProfileScopeHint();
    runAnalysis(repoPath, true);
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") analyzeBtn.click();
  });
  input.addEventListener("input", () => settings.updateProfileScopeHint());

  document
    .getElementById("analyzeCurrentPage")
    .addEventListener("click", async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      const repoPath = parseRepoInput(tab?.url || "");
      if (!repoPath)
        return showError("Current page is not a GitHub repository.");
      input.value = repoPath;
      chrome.storage.local.set({ lastRepo: repoPath });
      settings.updateProfileScopeHint();
      runAnalysis(repoPath);
    });

  const refreshData = () => {
    if (currentRepoPath) runAnalysis(currentRepoPath, true);
  };
  document.getElementById("refreshData").addEventListener("click", refreshData);
  document
    .getElementById("refreshDataInline")
    ?.addEventListener("click", refreshData);

  document.getElementById("clearCache").addEventListener("click", () => {
    chrome.storage.local.get(null, (items) => {
      const cacheKeys = Object.keys(items).filter(
        (key) => key.startsWith("cache_") || key.startsWith("analysisState_"),
      );
      const notice = document.getElementById("cacheNotice");
      if (cacheKeys.length === 0) {
        notice.textContent = "🗑 No cached analyses to clear";
        notice.classList.remove("hidden");
        setTimeout(() => notice.classList.add("hidden"), 2000);
        return;
      }
      chrome.storage.local.remove(cacheKeys, () => {
        notice.textContent = `🗑 Cleared ${cacheKeys.length} cached entr${
          cacheKeys.length === 1 ? "y" : "ies"
        }`;
        notice.classList.remove("hidden");
        setTimeout(() => notice.classList.add("hidden"), 2000);
      });
    });
  });

  document.getElementById("saveToken").addEventListener("click", async () => {
    const val = document.getElementById("githubToken").value.trim();
    await saveToken(val);
    const status = document.getElementById("tokenStatus");
    if (val) {
      status.textContent = "✅ Token active — 5,000 req/hr limit";
      status.style.color = "var(--success)";
    } else {
      status.textContent =
        "🌐 Public repos work without token. Private repos require a token.";
      status.style.color = "var(--text-muted)";
    }
  });

  document
    .getElementById("themeToggle")
    ?.addEventListener("click", async () => {
      const newTheme =
        document.documentElement.dataset.theme === "light" ? "dark" : "light";
      applyUiTheme(newTheme);
      try {
        const prefs = await getSettingsFilterPreferences();
        await saveSettingsFilterPreferences({ ...prefs, theme: newTheme });
      } catch {}
    });

  document.getElementById("settingsToggle").addEventListener("click", () => {
    const willOpen = settingsPanel.classList.contains("hidden");
    settingsPanel.classList.toggle("hidden");
    if (!willOpen) setNavActive(currentMainView);
  });
  settingsBackBtn?.addEventListener("click", () => {
    settingsPanel.classList.add("hidden");
    setNavActive(currentMainView);
  });

  navStats?.addEventListener("click", () => setMainView("stats"));
  navHistory?.addEventListener("click", () => setMainView("history"));
  navTrends?.addEventListener("click", () => setMainView("explorer"));
  navCompare?.addEventListener("click", () => setMainView("compare"));
  navExport?.addEventListener("click", () => setMainView("export"));

  historyBackBtn?.addEventListener("click", () => setMainView("stats"));
  historyRefreshBtn?.addEventListener("click", () => {
    history.renderHistoryViewData();
    driveSync
      .requestDriveSyncStatus({
        pull: true,
        reason: "history_refresh",
        minIntervalMs: 5000,
      })
      .catch(() => {});
  });
  explorerBackBtn?.addEventListener("click", () => setMainView("stats"));
  compareBackBtn?.addEventListener("click", () => setMainView("stats"));
  exportBackBtn?.addEventListener("click", () => setMainView("stats"));
  exportDoneBtn?.addEventListener("click", () => setMainView("stats"));

  exportJsonBtn?.addEventListener("click", () =>
    exportMod.exportCurrentAnalysis("json"),
  );
  exportCsvBtn?.addEventListener("click", () =>
    exportMod.exportCurrentAnalysis("csv"),
  );
});
