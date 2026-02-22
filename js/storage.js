import {
  ANALYSIS_FILTERS_KEY,
  ANALYSIS_REPO_FILTER_PROFILES_KEY,
  SETTINGS_FILTER_PREFERENCES_KEY,
  ANALYSIS_HISTORY_KEY,
  BRANCH_COMPARE_SELECTIONS_KEY,
  DEFAULT_ANALYSIS_FILTERS,
  DEFAULT_SETTINGS_FILTER_PREFERENCES,
  HISTORY_MAX_ENTRIES,
} from "./constants.js";

import {
  normalizeFilters,
  normalizeSettingsFilterPreferences,
  buildSettingsPreferencesFromFilters,
  normalizeRepoKey,
  toHistoryEntry,
  getFilterSignature,
} from "./utils.js";

// ─── Cache ─────────────────────────────────────────────────────
function getCacheKey(repoPath, filters) {
  const repoKey = repoPath.replace(/\//g, "__");
  const filterSignature = getFilterSignature(filters);
  return `cache_${repoKey}__${filterSignature}`;
}

export async function loadFromCache(repoPath, filters) {
  const cacheKey = getCacheKey(repoPath, filters);
  return new Promise((resolve) => {
    chrome.storage.local.get(cacheKey, (result) => {
      const cached = result[cacheKey];
      if (!cached) return resolve(null);
      const age = Date.now() - new Date(cached.analyzedAt).getTime();
      if (age > 30 * 60 * 1000) return resolve(null);
      resolve(cached);
    });
  });
}

export async function saveToCache(repoPath, filters, data) {
  const cacheKey = getCacheKey(repoPath, filters);
  return new Promise((resolve) => {
    chrome.storage.local.set({ [cacheKey]: data }, resolve);
  });
}

function getBranchScopedRepoPath(repoPath, branchName = "") {
  const cleanRepo = String(repoPath || "").trim();
  const cleanBranch = String(branchName || "").trim();
  if (!cleanBranch) return cleanRepo;
  return `${cleanRepo}__branch__${encodeURIComponent(cleanBranch)}`;
}

export async function loadFromCacheForBranch(
  repoPath,
  filters,
  branchName = "",
) {
  return loadFromCache(getBranchScopedRepoPath(repoPath, branchName), filters);
}

export async function saveToCacheForBranch(
  repoPath,
  filters,
  branchName = "",
  data,
) {
  return saveToCache(
    getBranchScopedRepoPath(repoPath, branchName),
    filters,
    data,
  );
}

// ─── Analysis Filters ──────────────────────────────────────────
export async function getAnalysisFilters() {
  return new Promise((resolve) => {
    chrome.storage.local.get(ANALYSIS_FILTERS_KEY, (result) => {
      const raw = result[ANALYSIS_FILTERS_KEY] || DEFAULT_ANALYSIS_FILTERS;
      resolve(normalizeFilters(raw));
    });
  });
}

export async function saveAnalysisFilters(filters) {
  const normalized = normalizeFilters(filters);
  return new Promise((resolve) => {
    chrome.storage.local.set({ [ANALYSIS_FILTERS_KEY]: normalized }, () =>
      resolve(normalized),
    );
  });
}

// ─── Repo Filter Profiles ──────────────────────────────────────
export async function getRepoFilterProfiles() {
  return new Promise((resolve) => {
    chrome.storage.local.get(ANALYSIS_REPO_FILTER_PROFILES_KEY, (result) => {
      const raw = result[ANALYSIS_REPO_FILTER_PROFILES_KEY];
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return resolve({});
      }
      resolve(raw);
    });
  });
}

export async function saveRepoFilterProfiles(profiles) {
  return new Promise((resolve) => {
    chrome.storage.local.set(
      { [ANALYSIS_REPO_FILTER_PROFILES_KEY]: profiles },
      resolve,
    );
  });
}

export async function getRepoProfileFilters(repoPath) {
  const repoKey = normalizeRepoKey(repoPath);
  if (!repoKey) return null;
  const profiles = await getRepoFilterProfiles();
  const raw = profiles[repoKey];
  if (!raw) return null;
  return normalizeFilters(raw);
}

export async function saveRepoProfileFilters(repoPath, filters) {
  const repoKey = normalizeRepoKey(repoPath);
  if (!repoKey) return null;
  const profiles = await getRepoFilterProfiles();
  profiles[repoKey] = normalizeFilters(filters);
  await saveRepoFilterProfiles(profiles);
  return profiles[repoKey];
}

export async function deleteRepoProfileFilters(repoPath) {
  const repoKey = normalizeRepoKey(repoPath);
  if (!repoKey) return false;
  const profiles = await getRepoFilterProfiles();
  if (!profiles[repoKey]) return false;
  delete profiles[repoKey];
  await saveRepoFilterProfiles(profiles);
  return true;
}

// ─── Branch Compare Selections ─────────────────────────────────
export async function getBranchCompareSelections() {
  return new Promise((resolve) => {
    chrome.storage.local.get(BRANCH_COMPARE_SELECTIONS_KEY, (result) => {
      const raw = result[BRANCH_COMPARE_SELECTIONS_KEY];
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        resolve({});
        return;
      }
      resolve(raw);
    });
  });
}

export async function getSavedBranchCompareSelection(repoPath) {
  const key = normalizeRepoKey(repoPath);
  if (!key) return null;
  const all = await getBranchCompareSelections();
  const selected = all[key];
  if (!selected || typeof selected !== "object") return null;
  const source = String(selected.source || "").trim();
  const target = String(selected.target || "").trim();
  if (!source || !target) return null;
  return { source, target };
}

export async function saveBranchCompareSelection(
  repoPath,
  sourceBranch,
  targetBranch,
) {
  const key = normalizeRepoKey(repoPath);
  const source = String(sourceBranch || "").trim();
  const target = String(targetBranch || "").trim();
  if (!key || !source || !target) return;
  const all = await getBranchCompareSelections();
  all[key] = { source, target };
  return new Promise((resolve) => {
    chrome.storage.local.set({ [BRANCH_COMPARE_SELECTIONS_KEY]: all }, resolve);
  });
}

// ─── Effective Filters ─────────────────────────────────────────
export async function getEffectiveFiltersForRepo(repoPath) {
  const repoFilters = await getRepoProfileFilters(repoPath);
  if (repoFilters) {
    return {
      filters: repoFilters,
      profileScope: "repo",
      profileRepo: normalizeRepoKey(repoPath),
    };
  }

  const globalFilters = await getAnalysisFilters();
  return {
    filters: globalFilters,
    profileScope: "global",
    profileRepo: null,
  };
}

// ─── GitHub Token ──────────────────────────────────────────────
export async function getToken() {
  return new Promise((resolve) => {
    chrome.storage.local.get("githubToken", (result) =>
      resolve(result.githubToken || ""),
    );
  });
}

export async function saveToken(token) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ githubToken: token }, resolve);
  });
}

// ─── Settings Preferences ──────────────────────────────────────
export async function getSettingsFilterPreferences(
  seedFilters = DEFAULT_ANALYSIS_FILTERS,
) {
  return new Promise((resolve) => {
    chrome.storage.local.get(SETTINGS_FILTER_PREFERENCES_KEY, (result) => {
      const stored = result[SETTINGS_FILTER_PREFERENCES_KEY];
      if (stored && typeof stored === "object" && !Array.isArray(stored)) {
        resolve(normalizeSettingsFilterPreferences(stored));
        return;
      }
      const normalizedSeed = normalizeFilters(seedFilters);
      const hasSeedRules =
        normalizedSeed.applyExcludes ||
        normalizedSeed.excludeExtensions.length > 0 ||
        normalizedSeed.excludePaths.length > 0;
      if (hasSeedRules) {
        resolve(buildSettingsPreferencesFromFilters(seedFilters));
        return;
      }
      resolve(
        normalizeSettingsFilterPreferences(DEFAULT_SETTINGS_FILTER_PREFERENCES),
      );
    });
  });
}

export async function saveSettingsFilterPreferences(preferences) {
  const normalized = normalizeSettingsFilterPreferences({
    ...preferences,
    savedAt: Date.now(),
  });
  return new Promise((resolve) => {
    chrome.storage.local.set(
      { [SETTINGS_FILTER_PREFERENCES_KEY]: normalized },
      () => resolve(normalized),
    );
  });
}

// ─── Analysis History ──────────────────────────────────────────
export async function getAnalysisHistoryEntries() {
  return new Promise((resolve) => {
    chrome.storage.local.get(ANALYSIS_HISTORY_KEY, (result) => {
      const raw = result[ANALYSIS_HISTORY_KEY];
      if (!Array.isArray(raw)) {
        resolve([]);
        return;
      }
      const cleaned = raw
        .filter((item) => item && typeof item === "object")
        .map((item) => {
          const repoPath = normalizeRepoKey(
            item.repoPath || item.repoName || "",
          );
          const analyzedAt = item.analyzedAt || new Date().toISOString();
          return {
            ...item,
            id: item.id || `${repoPath}__${new Date(analyzedAt).toISOString()}`,
            repoPath,
            analyzedAt,
            totalLines: Number(item.totalLines || 0),
            totalCode: Number(item.totalCode || 0),
            totalComments: Number(item.totalComments || 0),
            totalBlank: Number(item.totalBlank || 0),
            filesAnalyzed: Number(item.filesAnalyzed || 0),
          };
        })
        .filter((item) => item.repoPath)
        .sort((a, b) => new Date(b.analyzedAt) - new Date(a.analyzedAt));
      resolve(cleaned);
    });
  });
}

export async function saveAnalysisHistoryEntries(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const limited = list.slice(0, HISTORY_MAX_ENTRIES);
  return new Promise((resolve) => {
    chrome.storage.local.set({ [ANALYSIS_HISTORY_KEY]: limited }, () =>
      resolve(limited),
    );
  });
}

export async function recordAnalysisHistoryEntry(data) {
  const entry = toHistoryEntry(data);
  if (!entry) return null;
  const existing = await getAnalysisHistoryEntries();
  const duplicateIndex = existing.findIndex((item) => item.id === entry.id);
  if (duplicateIndex >= 0) return existing;
  const merged = [entry, ...existing];
  return saveAnalysisHistoryEntries(merged);
}
