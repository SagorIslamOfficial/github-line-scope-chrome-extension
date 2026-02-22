// ─── Compare View ─────────────────────────────────────────────
// Handles repo-vs-repo comparison and branch-vs-branch comparison.
// ctx: { getLatestAnalysisData(), getCurrentRepoPath(), getInputValue(), toUserFacingErrorMessage(e, b) }

import { COMPARE_TARGET_REPO_KEY } from "../constants.js";
import {
  formatNumber,
  formatSignedNumber,
  getLanguageShareRows,
  normalizeRepoKey,
  parseRepoInput,
  unique,
  toPercent,
} from "../utils.js";
import {
  loadFromCache,
  saveToCache,
  loadFromCacheForBranch,
  saveToCacheForBranch,
  getEffectiveFiltersForRepo,
  getToken,
  getSavedBranchCompareSelection,
  saveBranchCompareSelection,
} from "../storage.js";
import {
  analyzeRepo,
  fetchRepoBranches,
  fetchRepoBranchCompare,
} from "../api.js";

export function initCompareView(ctx) {
  // ── DOM ─────────────────────────────────────────────────────
  const compareRunHeaderBtn = document.getElementById("compareRunHeaderBtn");
  const compareRepoInput = document.getElementById("compareRepoInput");
  const compareRunBtn = document.getElementById("compareRunBtn");
  const compareStatus = document.getElementById("compareStatus");
  const compareRepoAName = document.getElementById("compareRepoAName");
  const compareRepoABranch = document.getElementById("compareRepoABranch");
  const compareRepoBName = document.getElementById("compareRepoBName");
  const compareRepoBBranch = document.getElementById("compareRepoBBranch");
  const compareDeltaSummary = document.getElementById("compareDeltaSummary");
  const compareMetricsList = document.getElementById("compareMetricsList");
  const compareLangALead = document.getElementById("compareLangALead");
  const compareLangBLead = document.getElementById("compareLangBLead");
  const compareLangAStack = document.getElementById("compareLangAStack");
  const compareLangBStack = document.getElementById("compareLangBStack");
  const compareInsightText = document.getElementById("compareInsightText");
  const branchCompareRepoLabel = document.getElementById(
    "branchCompareRepoLabel",
  );
  const branchSourceSelect = document.getElementById("branchSourceSelect");
  const branchTargetSelect = document.getElementById("branchTargetSelect");
  const branchSwapBtn = document.getElementById("branchSwapBtn");
  const branchCompareRunBtn = document.getElementById("branchCompareRunBtn");
  const branchCompareStatus = document.getElementById("branchCompareStatus");
  const branchDeltaPct = document.getElementById("branchDeltaPct");
  const branchDeltaNet = document.getElementById("branchDeltaNet");
  const branchDeltaAdditions = document.getElementById("branchDeltaAdditions");
  const branchDeltaDeletions = document.getElementById("branchDeltaDeletions");
  const branchLanguageSummary = document.getElementById(
    "branchLanguageSummary",
  );
  const branchLanguageList = document.getElementById("branchLanguageList");
  const branchFilesSummary = document.getElementById("branchFilesSummary");
  const branchFilesList = document.getElementById("branchFilesList");

  // ── Local State ─────────────────────────────────────────────
  let compareRepoPath = "";
  let compareRepoData = null;
  let compareIsLoading = false;
  let branchCompareRepoPath = "";
  let branchCompareLoadedRepoKey = "";
  let branchCompareBranches = [];
  let branchCompareSource = "";
  let branchCompareTarget = "";
  let branchCompareData = null;
  let branchCompareIsLoading = false;

  // ── Status Helpers ──────────────────────────────────────────
  const setCompareStatusMessage = (
    message,
    color = "var(--text-muted)",
    autoHide = false,
  ) => {
    if (!compareStatus) return;
    if (!message) {
      compareStatus.textContent = "";
      compareStatus.classList.add("hidden");
      return;
    }
    compareStatus.textContent = message;
    compareStatus.style.color = color;
    compareStatus.classList.remove("hidden");
    if (!autoHide) return;
    setTimeout(() => {
      if (compareStatus.textContent === message) {
        compareStatus.classList.add("hidden");
      }
    }, 2200);
  };

  const setCompareLoading = (loading) => {
    compareIsLoading = Boolean(loading);
    if (compareRunBtn) compareRunBtn.disabled = compareIsLoading;
    if (compareRunHeaderBtn) compareRunHeaderBtn.disabled = compareIsLoading;
    if (compareRepoInput) compareRepoInput.disabled = compareIsLoading;
  };

  const getRepoAPathForCompare = () => {
    const latestAnalysisData = ctx.getLatestAnalysisData();
    const currentRepoPath = ctx.getCurrentRepoPath();
    const fromAnalysis = latestAnalysisData?.repoInfo?.full_name || "";
    const fromCurrent = currentRepoPath || "";
    const parsed = parseRepoInput(ctx.getInputValue().trim()) || "";
    return normalizeRepoKey(fromAnalysis || fromCurrent || parsed);
  };

  const setBranchCompareStatusMessage = (
    message,
    color = "var(--text-muted)",
    autoHide = false,
  ) => {
    if (!branchCompareStatus) return;
    if (!message) {
      branchCompareStatus.textContent = "";
      branchCompareStatus.classList.add("hidden");
      return;
    }
    branchCompareStatus.textContent = message;
    branchCompareStatus.style.color = color;
    branchCompareStatus.classList.remove("hidden");
    if (!autoHide) return;
    setTimeout(() => {
      if (branchCompareStatus.textContent === message) {
        branchCompareStatus.classList.add("hidden");
      }
    }, 2200);
  };

  const setBranchCompareLoading = (loading) => {
    branchCompareIsLoading = Boolean(loading);
    if (branchSourceSelect)
      branchSourceSelect.disabled = branchCompareIsLoading;
    if (branchTargetSelect)
      branchTargetSelect.disabled = branchCompareIsLoading;
    if (branchCompareRunBtn)
      branchCompareRunBtn.disabled = branchCompareIsLoading;
    if (branchSwapBtn) branchSwapBtn.disabled = branchCompareIsLoading;
  };

  const getBranchCompareRepoPath = () => {
    const latestAnalysisData = ctx.getLatestAnalysisData();
    const fromAnalysis = parseRepoInput(
      latestAnalysisData?.repoInfo?.full_name || "",
    );
    if (fromAnalysis) return fromAnalysis;
    const parsed = parseRepoInput(ctx.getInputValue().trim());
    return parsed || ctx.getCurrentRepoPath() || "";
  };

  // ── Language & Bar Helpers ───────────────────────────────────
  const getLanguageLineMap = (data) => {
    const map = new Map();
    for (const [lang, metrics] of Object.entries(data?.langMetrics || {})) {
      const total = Number(metrics?.total || 0);
      if (total > 0) map.set(lang, total);
    }
    return map;
  };

  const getBranchLanguageRows = (sourceData, targetData, limit = 5) => {
    const sourceMap = getLanguageLineMap(sourceData);
    const targetMap = getLanguageLineMap(targetData);
    const sourceTotal = [...sourceMap.values()].reduce((sum, v) => sum + v, 0);
    const targetTotal = [...targetMap.values()].reduce((sum, v) => sum + v, 0);

    const allLanguages = unique([...sourceMap.keys(), ...targetMap.keys()]);
    const rows = allLanguages
      .map((lang) => {
        const sourceLines = Number(sourceMap.get(lang) || 0);
        const targetLines = Number(targetMap.get(lang) || 0);
        return {
          lang,
          sourceLines,
          targetLines,
          sourcePct: toPercent(sourceLines, sourceTotal),
          targetPct: toPercent(targetLines, targetTotal),
          total: sourceLines + targetLines,
        };
      })
      .filter((row) => row.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, limit);

    return {
      rows,
      sourceLead: rows[0]?.lang || "No language data",
      sourceTotal,
      targetTotal,
    };
  };

  const toBarWidth = (pct) => {
    const value = Number(pct || 0);
    if (value <= 0) return 0;
    return Math.max(2, Math.min(100, value));
  };

  const setBranchDeltaTone = (element, value) => {
    if (!element) return;
    element.classList.remove("positive", "negative");
    if (value > 0) element.classList.add("positive");
    if (value < 0) element.classList.add("negative");
  };

  // ── Branch Select Rendering ───────────────────────────────────
  const renderBranchSelectOptions = (branches, sourceBranch, targetBranch) => {
    const list = Array.isArray(branches) ? branches : [];
    const source = String(sourceBranch || "").trim();
    const target = String(targetBranch || "").trim();
    const hasOptions = list.length > 0;
    const sourceFallback = source || list[0] || "";
    const targetFallback =
      target || list.find((name) => name !== sourceFallback) || sourceFallback;

    [branchSourceSelect, branchTargetSelect].forEach((selectEl, index) => {
      if (!selectEl) return;
      selectEl.innerHTML = "";
      if (!hasOptions) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "No branches";
        selectEl.appendChild(option);
        selectEl.disabled = true;
        return;
      }

      for (const branch of list) {
        const option = document.createElement("option");
        option.value = branch;
        option.textContent = branch;
        selectEl.appendChild(option);
      }

      const desired = index === 0 ? sourceFallback : targetFallback;
      selectEl.value = list.includes(desired) ? desired : list[0];
      selectEl.disabled = false;
    });

    branchCompareSource = branchSourceSelect?.value || "";
    branchCompareTarget = branchTargetSelect?.value || "";
  };

  // ── Branch List Rendering ────────────────────────────────────
  const renderBranchLanguageRows = (rows) => {
    if (!branchLanguageList) return;
    branchLanguageList.innerHTML = "";
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "empty-mini";
      empty.textContent = "Run a branch comparison to see language deltas.";
      branchLanguageList.appendChild(empty);
      return;
    }

    for (const row of rows) {
      const item = document.createElement("article");
      item.className = "branch-language-item";
      const sourceWidth = toBarWidth(row.sourcePct);
      const targetWidth = toBarWidth(row.targetPct);
      item.innerHTML = `
        <div class="branch-language-head">
          <span class="branch-language-name">${row.lang}</span>
          <span class="branch-language-ratio">${Math.round(row.sourcePct)}% vs ${Math.round(row.targetPct)}%</span>
        </div>
        <div class="branch-language-track">
          <span class="branch-language-fill source" style="width:${sourceWidth}%"></span>
          <span class="branch-language-fill target" style="width:${targetWidth}%"></span>
        </div>
      `;
      branchLanguageList.appendChild(item);
    }
  };

  const renderBranchFilesRows = (files) => {
    if (!branchFilesList) return;
    branchFilesList.innerHTML = "";
    if (!files.length) {
      const empty = document.createElement("div");
      empty.className = "empty-mini";
      empty.textContent = "No file-level delta available for this branch pair.";
      branchFilesList.appendChild(empty);
      return;
    }

    for (const file of files) {
      const additions = Number(file.additions || 0);
      const deletions = Number(file.deletions || 0);
      const status = String(file.status || "modified").replace(/_/g, " ");
      const row = document.createElement("article");
      row.className = "branch-file-item";
      row.innerHTML = `
        <div class="branch-file-main">
          <p class="branch-file-path">${file.filename || "Unknown file"}</p>
          <p class="branch-file-meta">${status}</p>
        </div>
        <div class="branch-file-delta">
          <span class="plus">+${formatNumber(additions)}</span>
          <span class="minus">-${formatNumber(deletions)}</span>
        </div>
      `;
      branchFilesList.appendChild(row);
    }
  };

  const renderBranchComparisonData = () => {
    const repoPath = branchCompareRepoPath || getBranchCompareRepoPath();
    if (branchCompareRepoLabel) {
      branchCompareRepoLabel.textContent = repoPath || "Current Repo";
    }

    if (!branchCompareData) {
      if (branchDeltaNet) {
        branchDeltaNet.textContent = "0";
        branchDeltaNet.classList.remove("positive", "negative");
      }
      if (branchDeltaPct) {
        branchDeltaPct.textContent = "0%";
        branchDeltaPct.classList.remove("positive", "negative");
      }
      if (branchDeltaAdditions) {
        branchDeltaAdditions.textContent = "+0";
        branchDeltaAdditions.classList.remove("positive", "negative");
      }
      if (branchDeltaDeletions) {
        branchDeltaDeletions.textContent = "-0";
        branchDeltaDeletions.classList.remove("positive", "negative");
      }
      if (branchLanguageSummary)
        branchLanguageSummary.textContent = "Source vs Compare";
      if (branchFilesSummary) branchFilesSummary.textContent = "0 Files";
      renderBranchLanguageRows([]);
      renderBranchFilesRows([]);
      return;
    }

    const {
      sourceData,
      targetData,
      sourceBranch,
      targetBranch,
      compareSummary,
    } = branchCompareData;
    const sourceTotal = Number(sourceData?.totalLines || 0);
    const targetTotal = Number(targetData?.totalLines || 0);
    const netDelta = targetTotal - sourceTotal;
    const deltaPct = sourceTotal > 0 ? (netDelta / sourceTotal) * 100 : 0;

    const compareFiles = Array.isArray(compareSummary?.files)
      ? compareSummary.files
      : [];
    const additions = compareFiles.reduce(
      (sum, file) => sum + Number(file?.additions || 0),
      0,
    );
    const deletions = compareFiles.reduce(
      (sum, file) => sum + Number(file?.deletions || 0),
      0,
    );

    if (branchDeltaNet) {
      branchDeltaNet.textContent = formatSignedNumber(netDelta);
      setBranchDeltaTone(branchDeltaNet, netDelta);
    }
    if (branchDeltaPct) {
      const pctLabel = Number.isFinite(deltaPct)
        ? `${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(1)}%`
        : "0%";
      branchDeltaPct.textContent = pctLabel;
      setBranchDeltaTone(branchDeltaPct, deltaPct);
    }
    if (branchDeltaAdditions) {
      branchDeltaAdditions.textContent = `+${formatNumber(additions)}`;
      branchDeltaAdditions.classList.remove("negative");
      branchDeltaAdditions.classList.add("positive");
    }
    if (branchDeltaDeletions) {
      branchDeltaDeletions.textContent = `-${formatNumber(deletions)}`;
      branchDeltaDeletions.classList.remove("positive");
      branchDeltaDeletions.classList.add("negative");
    }

    if (branchLanguageSummary) {
      branchLanguageSummary.textContent = `${sourceBranch} vs ${targetBranch}`;
    }

    const languageRows = getBranchLanguageRows(sourceData, targetData, 5).rows;
    renderBranchLanguageRows(languageRows);

    const topFiles = [...compareFiles]
      .sort((a, b) => Number(b?.changes || 0) - Number(a?.changes || 0))
      .slice(0, 6);
    if (branchFilesSummary) {
      branchFilesSummary.textContent = `${formatNumber(compareFiles.length)} Files`;
    }
    renderBranchFilesRows(topFiles);
  };

  // ── Branch Load & Run ────────────────────────────────────────
  const loadBranchOptionsForCurrentRepo = async (
    options = { forceRefresh: false, silent: false },
  ) => {
    const { forceRefresh = false, silent = false } = options;
    const repoPath = getBranchCompareRepoPath();
    const repoKey = normalizeRepoKey(repoPath);
    branchCompareRepoPath = repoPath;
    if (
      branchCompareData &&
      normalizeRepoKey(branchCompareData.repoPath) !== repoKey
    ) {
      branchCompareData = null;
    }
    if (branchCompareRepoLabel) {
      branchCompareRepoLabel.textContent = repoPath || "Current Repo";
    }

    if (!repoPath) {
      branchCompareLoadedRepoKey = "";
      branchCompareBranches = [];
      branchCompareSource = "";
      branchCompareTarget = "";
      branchCompareData = null;
      renderBranchSelectOptions([], "", "");
      renderBranchComparisonData();
      if (!silent) {
        setBranchCompareStatusMessage(
          "Set a repository first, then compare branches.",
          "var(--warning)",
        );
      }
      return;
    }

    if (
      !forceRefresh &&
      repoKey === branchCompareLoadedRepoKey &&
      branchCompareBranches.length
    ) {
      renderBranchSelectOptions(
        branchCompareBranches,
        branchCompareSource,
        branchCompareTarget,
      );
      renderBranchComparisonData();
      return;
    }

    setBranchCompareLoading(true);
    if (!silent) setBranchCompareStatusMessage("Loading branch list...");

    try {
      const token = (await getToken()).trim();
      const [owner, repo] = repoPath.split("/");
      const branches = await fetchRepoBranches(owner, repo, token);
      branchCompareBranches = branches;
      branchCompareLoadedRepoKey = repoKey;

      if (!branches.length) {
        branchCompareSource = "";
        branchCompareTarget = "";
        renderBranchSelectOptions([], "", "");
        branchCompareData = null;
        renderBranchComparisonData();
        setBranchCompareStatusMessage(
          "No branches available for this repository.",
          "var(--warning)",
        );
        return;
      }

      const savedPair = await getSavedBranchCompareSelection(repoPath);
      const latestAnalysisData = ctx.getLatestAnalysisData();
      const analyzedBranch =
        String(latestAnalysisData?.analyzedBranch || "").trim() ||
        String(latestAnalysisData?.repoInfo?.default_branch || "").trim();
      let sourceBranch = savedPair?.source || analyzedBranch || branches[0];
      if (!branches.includes(sourceBranch)) sourceBranch = branches[0];
      let targetBranch =
        savedPair?.target ||
        branches.find((name) => name !== sourceBranch) ||
        sourceBranch;
      if (!branches.includes(targetBranch)) {
        targetBranch =
          branches.find((name) => name !== sourceBranch) || sourceBranch;
      }
      if (targetBranch === sourceBranch && branches.length > 1) {
        targetBranch =
          branches.find((name) => name !== sourceBranch) || sourceBranch;
      }

      branchCompareSource = sourceBranch;
      branchCompareTarget = targetBranch;
      renderBranchSelectOptions(branches, sourceBranch, targetBranch);

      const hasSameRenderedPair =
        branchCompareData &&
        normalizeRepoKey(branchCompareData.repoPath) === repoKey &&
        branchCompareData.sourceBranch === sourceBranch &&
        branchCompareData.targetBranch === targetBranch;
      if (!hasSameRenderedPair) branchCompareData = null;

      renderBranchComparisonData();
      await saveBranchCompareSelection(repoPath, sourceBranch, targetBranch);

      if (!silent) {
        setBranchCompareStatusMessage(
          `Loaded ${branches.length} branches.`,
          "var(--success)",
          true,
        );
      }
    } catch (error) {
      branchCompareBranches = [];
      branchCompareSource = "";
      branchCompareTarget = "";
      renderBranchSelectOptions([], "", "");
      branchCompareData = null;
      renderBranchComparisonData();
      const tokenProvided = Boolean((await getToken()).trim());
      setBranchCompareStatusMessage(
        `Unable to load branches: ${ctx.toUserFacingErrorMessage(error, tokenProvided)}`,
        "var(--error)",
      );
    } finally {
      setBranchCompareLoading(false);
    }
  };

  const runBranchComparison = async () => {
    if (branchCompareIsLoading) return;

    const repoPath = getBranchCompareRepoPath();
    if (!repoPath) {
      setBranchCompareStatusMessage(
        "Run or select a repository first.",
        "var(--warning)",
      );
      return;
    }

    if (
      !branchCompareBranches.length ||
      normalizeRepoKey(repoPath) !== branchCompareLoadedRepoKey
    ) {
      await loadBranchOptionsForCurrentRepo({ forceRefresh: true });
    }

    const sourceBranch = String(
      branchSourceSelect?.value || branchCompareSource || "",
    ).trim();
    const targetBranch = String(
      branchTargetSelect?.value || branchCompareTarget || "",
    ).trim();
    if (!sourceBranch || !targetBranch) {
      setBranchCompareStatusMessage(
        "Select source and compare branches.",
        "var(--warning)",
      );
      return;
    }
    if (sourceBranch === targetBranch) {
      setBranchCompareStatusMessage(
        "Pick two different branches to compare.",
        "var(--warning)",
      );
      return;
    }

    branchCompareSource = sourceBranch;
    branchCompareTarget = targetBranch;
    await saveBranchCompareSelection(repoPath, sourceBranch, targetBranch);

    setBranchCompareLoading(true);
    setBranchCompareStatusMessage("Comparing branches...");

    try {
      const token = (await getToken()).trim();
      const effective = await getEffectiveFiltersForRepo(repoPath);
      const [owner, repo] = repoPath.split("/");

      let sourceData = await loadFromCacheForBranch(
        repoPath,
        effective.filters,
        sourceBranch,
      );
      if (!sourceData) {
        sourceData = await analyzeRepo(
          repoPath,
          token,
          effective.filters,
          sourceBranch,
        );
        await saveToCacheForBranch(
          repoPath,
          effective.filters,
          sourceBranch,
          sourceData,
        );
      }

      let targetData = await loadFromCacheForBranch(
        repoPath,
        effective.filters,
        targetBranch,
      );
      if (!targetData) {
        targetData = await analyzeRepo(
          repoPath,
          token,
          effective.filters,
          targetBranch,
        );
        await saveToCacheForBranch(
          repoPath,
          effective.filters,
          targetBranch,
          targetData,
        );
      }

      const compareSummary = await fetchRepoBranchCompare(
        owner,
        repo,
        sourceBranch,
        targetBranch,
        token,
      );

      branchCompareData = {
        repoPath,
        sourceBranch,
        targetBranch,
        sourceData,
        targetData,
        compareSummary,
        analyzedAt: new Date().toISOString(),
      };

      renderBranchComparisonData();
      setBranchCompareStatusMessage(
        `${sourceBranch} → ${targetBranch} comparison complete.`,
        "var(--success)",
        true,
      );
    } catch (error) {
      const tokenProvided = Boolean((await getToken()).trim());
      setBranchCompareStatusMessage(
        `Branch comparison failed: ${ctx.toUserFacingErrorMessage(error, tokenProvided)}`,
        "var(--error)",
      );
    } finally {
      setBranchCompareLoading(false);
    }
  };

  const syncBranchSelectionFromInputs = (changed = "source") => {
    let sourceBranch = String(
      branchSourceSelect?.value || branchCompareSource || "",
    ).trim();
    let targetBranch = String(
      branchTargetSelect?.value || branchCompareTarget || "",
    ).trim();

    if (
      sourceBranch &&
      targetBranch &&
      sourceBranch === targetBranch &&
      branchCompareBranches.length > 1
    ) {
      if (changed === "source") {
        targetBranch =
          branchCompareBranches.find((name) => name !== sourceBranch) ||
          targetBranch;
      } else {
        sourceBranch =
          branchCompareBranches.find((name) => name !== targetBranch) ||
          sourceBranch;
      }
    }

    if (
      branchSourceSelect &&
      sourceBranch &&
      branchSourceSelect.value !== sourceBranch
    ) {
      branchSourceSelect.value = sourceBranch;
    }
    if (
      branchTargetSelect &&
      targetBranch &&
      branchTargetSelect.value !== targetBranch
    ) {
      branchTargetSelect.value = targetBranch;
    }

    branchCompareSource = sourceBranch;
    branchCompareTarget = targetBranch;

    const repoPath = getBranchCompareRepoPath();
    if (repoPath && sourceBranch && targetBranch) {
      saveBranchCompareSelection(repoPath, sourceBranch, targetBranch);
    }

    setBranchCompareStatusMessage("");
  };

  // ── Repo Compare Rendering ───────────────────────────────────
  const renderCompareLanguageStack = (container, shares, palette) => {
    if (!container) return;
    container.innerHTML = "";

    if (!shares.length) {
      const empty = document.createElement("span");
      empty.className = "compare-lang-segment empty";
      empty.textContent = "No data";
      container.appendChild(empty);
      return;
    }

    let consumed = 0;
    shares.forEach((row, index) => {
      const segment = document.createElement("span");
      segment.className = "compare-lang-segment";
      const remaining = Math.max(0, 100 - consumed);
      const remainingSegments = shares.length - index - 1;
      const minReserveForRemaining = remainingSegments * 2;
      let width;
      if (index === shares.length - 1) {
        width = remaining;
      } else {
        width = Math.min(
          Math.max(2, Math.round(row.pct)),
          Math.max(2, remaining - minReserveForRemaining),
        );
      }
      consumed += width;
      segment.style.width = `${width}%`;
      segment.style.background = palette[index] || palette[palette.length - 1];

      const pctLabel = `${Math.round(row.pct)}%`;
      const text =
        width >= 22
          ? `${row.lang} ${pctLabel}`
          : width >= 14
            ? `${row.lang}`
            : row.lang.slice(0, 2).toUpperCase();
      segment.textContent = text;
      segment.title = `${row.lang}: ${pctLabel}`;
      container.appendChild(segment);
    });
  };

  const buildCompareInsightText = (repoAData, repoBData) => {
    if (!repoAData || !repoBData) {
      return "Compare two repositories to generate a quick architecture and quality insight.";
    }

    const totalA = Number(repoAData.totalLines || 0);
    const totalB = Number(repoBData.totalLines || 0);
    const commentsA = Number(repoAData.totalComments || 0);
    const commentsB = Number(repoBData.totalComments || 0);
    const codeA = Number(repoAData.totalCode || 0);
    const codeB = Number(repoBData.totalCode || 0);

    let sizeInsight = "Both repositories are very close in codebase size.";
    if (totalA > totalB) {
      const ratio = totalB > 0 ? (totalA / totalB).toFixed(2) : "0";
      sizeInsight = `Repo A is larger in total codebase size (${ratio}x by lines).`;
    } else if (totalB > totalA) {
      const ratio = totalA > 0 ? (totalB / totalA).toFixed(2) : "0";
      sizeInsight = `Repo B is larger in total codebase size (${ratio}x by lines).`;
    }

    const docA = totalA > 0 ? commentsA / totalA : 0;
    const docB = totalB > 0 ? commentsB / totalB : 0;
    let docInsight =
      "Documentation density is similar between both repositories.";
    if (docA > docB) {
      const ratio = docB > 0 ? (docA / docB).toFixed(1) : "1.0";
      docInsight = `Repo A has stronger comment coverage (${ratio}x comment density).`;
    } else if (docB > docA) {
      const ratio = docA > 0 ? (docB / docA).toFixed(1) : "1.0";
      docInsight = `Repo B has stronger comment coverage (${ratio}x comment density).`;
    }

    const codeDensityA = totalA > 0 ? codeA / totalA : 0;
    const codeDensityB = totalB > 0 ? codeB / totalB : 0;
    let codeInsight = "Executable-code density is balanced.";
    if (codeDensityA > codeDensityB) {
      codeInsight = "Repo A has a slightly higher executable-code density.";
    } else if (codeDensityB > codeDensityA) {
      codeInsight = "Repo B has a slightly higher executable-code density.";
    }

    return `${sizeInsight} ${docInsight} ${codeInsight}`;
  };

  const renderCompareViewData = () => {
    const repoAData = ctx.getLatestAnalysisData();
    const repoBData = compareRepoData;

    const repoAName =
      repoAData?.repoInfo?.full_name || "Run analysis for Repo A";
    const repoABranch =
      repoAData?.analyzedBranch ||
      repoAData?.repoInfo?.default_branch ||
      "main";
    const repoBName =
      repoBData?.repoInfo?.full_name ||
      compareRepoPath ||
      parseRepoInput(compareRepoInput?.value?.trim() || "") ||
      "Set repository for Repo B";
    const repoBBranch =
      repoBData?.analyzedBranch ||
      repoBData?.repoInfo?.default_branch ||
      "main";

    if (compareRepoAName) compareRepoAName.textContent = repoAName;
    if (compareRepoABranch)
      compareRepoABranch.textContent = `${repoABranch} branch`;
    if (compareRepoBName) compareRepoBName.textContent = repoBName;
    if (compareRepoBBranch)
      compareRepoBBranch.textContent = `${repoBBranch} branch`;

    if (!compareMetricsList) return;

    if (!repoAData || !repoBData) {
      compareMetricsList.innerHTML = `
        <div class="empty-mini">
          Run analysis for Repo A, then enter Repo B and click Compare.
        </div>
      `;
      if (compareDeltaSummary) compareDeltaSummary.textContent = "Total Count";
      if (compareLangALead) compareLangALead.textContent = "No data";
      if (compareLangBLead) compareLangBLead.textContent = "No data";
      renderCompareLanguageStack(compareLangAStack, [], ["#2f9fff"]);
      renderCompareLanguageStack(compareLangBStack, [], ["#27d0a2"]);
      if (compareInsightText) {
        compareInsightText.textContent =
          "Compare two repositories to generate a quick architecture and quality insight.";
      }
      renderBranchComparisonData();
      return;
    }

    const metrics = [
      { label: "Total Lines of Code", key: "totalLines", prefer: "higher" },
      { label: "Actual Code", key: "totalCode", prefer: "higher" },
      {
        label: "Documentation (Comments)",
        key: "totalComments",
        prefer: "higher",
      },
      { label: "Blank Lines", key: "totalBlank", prefer: "lower" },
    ];

    compareMetricsList.innerHTML = "";
    const totalDelta =
      Number(repoAData.totalLines || 0) - Number(repoBData.totalLines || 0);
    if (compareDeltaSummary) {
      compareDeltaSummary.textContent =
        totalDelta === 0
          ? "Even Match"
          : `${formatSignedNumber(totalDelta)} Delta`;
    }

    for (const metric of metrics) {
      const aValue = Number(repoAData?.[metric.key] || 0);
      const bValue = Number(repoBData?.[metric.key] || 0);
      const maxValue = Math.max(1, aValue, bValue);
      const aWidth = Math.max(2, Math.round((aValue / maxValue) * 100));
      const bWidth = Math.max(2, Math.round((bValue / maxValue) * 100));

      let winner = "tie";
      if (aValue !== bValue) {
        winner =
          metric.prefer === "lower"
            ? aValue < bValue
              ? "a"
              : "b"
            : aValue > bValue
              ? "a"
              : "b";
      }

      const card = document.createElement("article");
      card.className = "compare-metric-card";
      const noteClass =
        winner === "a" ? "a-win" : winner === "b" ? "b-win" : "";
      const noteText =
        metric.key === "totalLines"
          ? `${formatSignedNumber(aValue - bValue)} Delta`
          : winner === "tie"
            ? "Even"
            : winner === "a"
              ? "Repo A wins"
              : "Repo B wins";

      card.innerHTML = `
        <div class="compare-metric-head">
          <span class="compare-metric-title">${metric.label}</span>
          <span class="compare-metric-note ${noteClass}">${noteText}</span>
        </div>
        <div class="compare-metric-values">
          <strong>${formatNumber(aValue)}</strong>
          <strong>${formatNumber(bValue)}</strong>
        </div>
        <div class="compare-metric-bars">
          <div class="compare-metric-bar">
            <div class="compare-metric-fill a" style="width:${aWidth}%"></div>
          </div>
          <div class="compare-metric-bar">
            <div class="compare-metric-fill b" style="width:${bWidth}%"></div>
          </div>
        </div>
      `;
      compareMetricsList.appendChild(card);
    }

    const langA = getLanguageShareRows(repoAData, 3);
    const langB = getLanguageShareRows(repoBData, 3);
    if (compareLangALead) compareLangALead.textContent = `${langA.lead} lead`;
    if (compareLangBLead) compareLangBLead.textContent = `${langB.lead} lead`;
    renderCompareLanguageStack(compareLangAStack, langA.rows, [
      "#2f9dff",
      "#2a7fd0",
      "#225f9a",
    ]);
    renderCompareLanguageStack(compareLangBStack, langB.rows, [
      "#27d0a2",
      "#1fb588",
      "#188567",
    ]);

    if (compareInsightText) {
      compareInsightText.textContent = buildCompareInsightText(
        repoAData,
        repoBData,
      );
    }
    renderBranchComparisonData();
  };

  // ── Repo Compare Run ─────────────────────────────────────────
  const runRepoComparison = async () => {
    if (compareIsLoading) return;

    const latestAnalysisData = ctx.getLatestAnalysisData();
    if (!latestAnalysisData) {
      setCompareStatusMessage(
        "Run analysis for Repo A before comparing.",
        "var(--warning)",
      );
      return;
    }

    const parsedRepo = parseRepoInput(compareRepoInput?.value?.trim() || "");
    if (!parsedRepo) {
      setCompareStatusMessage(
        "Enter a valid Repo B in owner/repo format or GitHub URL.",
        "var(--warning)",
      );
      return;
    }

    const normalizedA = getRepoAPathForCompare();
    if (normalizeRepoKey(parsedRepo) === normalizedA) {
      setCompareStatusMessage(
        "Repo B must be different from Repo A.",
        "var(--warning)",
      );
      return;
    }

    compareRepoPath = parsedRepo;
    if (compareRepoInput) compareRepoInput.value = parsedRepo;
    chrome.storage.local.set({ [COMPARE_TARGET_REPO_KEY]: parsedRepo });

    setCompareLoading(true);
    setCompareStatusMessage("Preparing comparison…");

    const token = (await getToken()).trim();
    try {
      const effective = await getEffectiveFiltersForRepo(parsedRepo);
      let data = await loadFromCache(parsedRepo, effective.filters);
      let fromCache = true;

      if (!data) {
        fromCache = false;
        data = await analyzeRepo(parsedRepo, token, effective.filters);
        await saveToCache(parsedRepo, effective.filters, data);
      }

      compareRepoData = data;
      renderCompareViewData();
      setCompareStatusMessage(
        fromCache
          ? `Compared with ${parsedRepo} (cached).`
          : `Compared with ${parsedRepo}.`,
        "var(--success)",
        true,
      );
    } catch (error) {
      const tokenProvided = Boolean(token);
      setCompareStatusMessage(
        `Compare failed: ${ctx.toUserFacingErrorMessage(error, tokenProvided)}`,
        "var(--error)",
      );
    } finally {
      setCompareLoading(false);
    }
  };

  // ── Cache Hydration ──────────────────────────────────────────
  const hydrateCompareDataFromCache = async () => {
    const parsedRepo = parseRepoInput(compareRepoInput?.value?.trim() || "");
    if (!parsedRepo) return;
    compareRepoPath = parsedRepo;
    try {
      const effective = await getEffectiveFiltersForRepo(parsedRepo);
      const cached = await loadFromCache(parsedRepo, effective.filters);
      if (cached) compareRepoData = cached;
    } catch {
      // ignore compare cache hydration errors
    }
  };

  // ── Event Listeners ──────────────────────────────────────────
  compareRunBtn?.addEventListener("click", () => {
    runRepoComparison();
  });

  compareRunHeaderBtn?.addEventListener("click", () => {
    runRepoComparison();
  });

  compareRepoInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      runRepoComparison();
    }
  });

  compareRepoInput?.addEventListener("input", () => {
    setCompareStatusMessage("");
  });

  branchSourceSelect?.addEventListener("change", () => {
    syncBranchSelectionFromInputs("source");
    branchCompareData = null;
    renderBranchComparisonData();
    setBranchCompareStatusMessage(
      "Branch selection updated. Click Compare Branches.",
      "var(--warning)",
    );
  });

  branchTargetSelect?.addEventListener("change", () => {
    syncBranchSelectionFromInputs("target");
    branchCompareData = null;
    renderBranchComparisonData();
    setBranchCompareStatusMessage(
      "Branch selection updated. Click Compare Branches.",
      "var(--warning)",
    );
  });

  branchSwapBtn?.addEventListener("click", () => {
    if (!branchSourceSelect || !branchTargetSelect) return;
    const previousSource = branchSourceSelect.value;
    branchSourceSelect.value = branchTargetSelect.value;
    branchTargetSelect.value = previousSource;
    syncBranchSelectionFromInputs("swap");
    runBranchComparison();
  });

  branchCompareRunBtn?.addEventListener("click", () => {
    runBranchComparison();
  });

  // ── Public API ───────────────────────────────────────────────
  return {
    renderCompareViewData,
    loadBranchOptionsForCurrentRepo,
    hydrateCompareDataFromCache,
  };
}
