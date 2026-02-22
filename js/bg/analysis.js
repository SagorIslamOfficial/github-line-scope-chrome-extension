import {
  normalizeFilters,
  getFilterSignature,
  getCacheKey,
  getAnalysisStateKey,
  getLang,
  compileExcludeRules,
  matchesExclude,
  analyzeLines,
  CACHE_TTL_MS,
  RUNNING_STALE_MS,
} from "./filter-utils.js";
import {
  githubFetch,
  fetchFileContent,
  getAllFiles,
  mapWithConcurrency,
  GitHubApiError,
} from "./github-api.js";
import { notifyAnalysisSuccess, notifyAnalysisError } from "./notify.js";
import { storageGet, storageSet } from "./storage.js";

export const DEFAULT_ANALYSIS_FILTERS = {
  applyExcludes: false,
  excludeExtensions: [],
  excludePaths: [],
};

// ─── Cache Helpers ─────────────────────────────────────────────
export async function loadFromCache(repoPath, filters) {
  const cacheKey = getCacheKey(repoPath, filters);
  const result = await storageGet(cacheKey);
  const cached = result[cacheKey];
  if (!cached) return null;
  const age = Date.now() - new Date(cached.analyzedAt).getTime();
  if (age > CACHE_TTL_MS) return null;
  return cached;
}

export async function saveToCache(repoPath, filters, data) {
  const cacheKey = getCacheKey(repoPath, filters);
  await storageSet({ [cacheKey]: data });
  return cacheKey;
}

export async function readAnalysisState(repoPath) {
  const key = getAnalysisStateKey(repoPath);
  const result = await storageGet(key);
  return result[key] || null;
}

export async function writeAnalysisState(repoPath, state) {
  const key = getAnalysisStateKey(repoPath);
  await storageSet({ [key]: state });
}

// ─── Analysis Core ─────────────────────────────────────────────
export async function analyzeRepo(repoPath, token, filters, onProgress) {
  const [owner, repo] = repoPath.split("/");
  const normalizedFilters = normalizeFilters(filters);

  const repoInfo = await githubFetch(`/repos/${owner}/${repo}`, token);
  const branchData = await githubFetch(
    `/repos/${owner}/${repo}/branches/${repoInfo.default_branch}`,
    token,
  );
  const treeSha = branchData.commit.commit.tree.sha;
  const allFiles = await getAllFiles(owner, repo, treeSha, token);
  const langBytes = await githubFetch(
    `/repos/${owner}/${repo}/languages`,
    token,
  );

  const filesInTree = allFiles.length;
  let filesToFetch = allFiles;
  if (normalizedFilters.applyExcludes) {
    const compiledRules = compileExcludeRules(normalizedFilters);
    filesToFetch = allFiles.filter(
      (file) => !matchesExclude(file.path, compiledRules),
    );
  }

  const fileResults = [];
  let totalLines = 0,
    totalCode = 0,
    totalComments = 0,
    totalBlank = 0;
  const langMetrics = {};
  let processed = 0;

  await mapWithConcurrency(filesToFetch, 8, async (file) => {
    const lang = getLang(file.path) || "Other";
    const content = await fetchFileContent(
      owner,
      repo,
      file.path,
      repoInfo.default_branch,
      token,
    );
    const metrics = analyzeLines(content, lang);
    fileResults.push({ path: file.path, lang, ...metrics });

    totalLines += metrics.total;
    totalCode += metrics.code;
    totalComments += metrics.comments;
    totalBlank += metrics.blank;

    if (!langMetrics[lang])
      langMetrics[lang] = {
        total: 0,
        code: 0,
        comments: 0,
        blank: 0,
        files: 0,
      };
    langMetrics[lang].total += metrics.total;
    langMetrics[lang].code += metrics.code;
    langMetrics[lang].comments += metrics.comments;
    langMetrics[lang].blank += metrics.blank;
    langMetrics[lang].files++;

    processed += 1;
    if (onProgress)
      onProgress({
        processed,
        total: filesToFetch.length,
        currentFile: file.path,
      });
  });

  fileResults.sort((a, b) => b.total - a.total);
  return {
    repoInfo,
    totalLines,
    totalCode,
    totalComments,
    totalBlank,
    langMetrics,
    langBytes,
    fileResults,
    analyzedAt: new Date().toISOString(),
    filesInTree,
    filesExcluded: filesInTree - filesToFetch.length,
    filesAnalyzed: filesToFetch.length,
    applyExcludesUsed: normalizedFilters.applyExcludes,
    activeExcludeExtensions: normalizedFilters.applyExcludes
      ? normalizedFilters.excludeExtensions
      : [],
    activeExcludePaths: normalizedFilters.applyExcludes
      ? normalizedFilters.excludePaths
      : [],
  };
}

// ─── Job Lifecycle ─────────────────────────────────────────────
export function serializeError(error) {
  return {
    message: error?.message || "Unexpected error.",
    code: error?.code || "ANALYSIS_FAILED",
    status: error?.status ?? null,
  };
}

async function buildCompletedState(repoPath, filters, data, fromCache = false) {
  return {
    status: "completed",
    repoPath,
    updatedAt: Date.now(),
    completedAt: Date.now(),
    fromCache,
    filters: normalizeFilters(filters),
    filterSignature: getFilterSignature(filters),
    summary: {
      filesInTree: data.filesInTree || 0,
      filesAnalyzed: data.filesAnalyzed || 0,
      filesExcluded: data.filesExcluded || 0,
      analyzedAt: data.analyzedAt || new Date().toISOString(),
    },
  };
}

export const runningJobs = new Map();

export async function startAnalysisJob({
  repoPath,
  token,
  filters,
  forceRefresh,
}) {
  const normalizedFilters = normalizeFilters(
    filters || DEFAULT_ANALYSIS_FILTERS,
  );

  if (!/^[\w.-]+\/[\w.-]+$/.test(repoPath || "")) {
    throw new GitHubApiError(
      "Invalid repository format. Use owner/repo.",
      "INVALID_REPO_FORMAT",
      400,
    );
  }

  if (!forceRefresh) {
    const cached = await loadFromCache(repoPath, normalizedFilters);
    if (cached) {
      const completed = await buildCompletedState(
        repoPath,
        normalizedFilters,
        cached,
        true,
      );
      await writeAnalysisState(repoPath, completed);
      await notifyAnalysisSuccess(repoPath, cached, true);
      return { state: completed, data: cached };
    }
  }

  if (runningJobs.has(repoPath)) {
    const runningState = await readAnalysisState(repoPath);
    if (runningState?.status === "running")
      return { state: runningState, data: null };
  }

  const runningState = {
    status: "running",
    repoPath,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    fromCache: false,
    filters: normalizedFilters,
    filterSignature: getFilterSignature(normalizedFilters),
    progress: { processed: 0, total: 0, currentFile: "" },
  };
  await writeAnalysisState(repoPath, runningState);

  const jobPromise = (async () => {
    let latestProgress = { processed: 0, total: 0, currentFile: "" };
    let lastPersistedProcessed = 0;
    try {
      const data = await analyzeRepo(
        repoPath,
        token,
        normalizedFilters,
        (progress) => {
          latestProgress = progress;
          const shouldPersist =
            progress.processed === progress.total ||
            progress.processed - lastPersistedProcessed >= 10;
          if (!shouldPersist) return;
          lastPersistedProcessed = progress.processed;
          writeAnalysisState(repoPath, {
            ...runningState,
            status: "running",
            updatedAt: Date.now(),
            progress: latestProgress,
          }).catch(() => {});
        },
      );

      await saveToCache(repoPath, normalizedFilters, data);
      const completed = await buildCompletedState(
        repoPath,
        normalizedFilters,
        data,
        false,
      );
      completed.startedAt = runningState.startedAt;
      completed.progress = latestProgress;
      await writeAnalysisState(repoPath, completed);
      await notifyAnalysisSuccess(repoPath, data, false);
    } catch (error) {
      const serialized = serializeError(error);
      await writeAnalysisState(repoPath, {
        status: "error",
        repoPath,
        startedAt: runningState.startedAt,
        updatedAt: Date.now(),
        completedAt: Date.now(),
        fromCache: false,
        filters: normalizedFilters,
        filterSignature: getFilterSignature(normalizedFilters),
        progress: latestProgress,
        ...serialized,
      });
      await notifyAnalysisError(repoPath, serialized);
    } finally {
      runningJobs.delete(repoPath);
    }
  })();

  runningJobs.set(repoPath, jobPromise);
  return { state: runningState, data: null };
}

export async function getAnalysisStateWithData(repoPath) {
  const state = await readAnalysisState(repoPath);
  if (!state) return { state: null, data: null };

  if (state.status === "running" && !runningJobs.has(repoPath)) {
    const age = Date.now() - Number(state.updatedAt || state.startedAt || 0);
    if (age > RUNNING_STALE_MS) {
      const interrupted = {
        ...state,
        status: "error",
        code: "ANALYSIS_INTERRUPTED",
        message: "Analysis was interrupted. Start again.",
        updatedAt: Date.now(),
        completedAt: Date.now(),
      };
      await writeAnalysisState(repoPath, interrupted);
      return { state: interrupted, data: null };
    }
  }

  if (state.status === "completed") {
    const filters = state.filters || DEFAULT_ANALYSIS_FILTERS;
    const cached = await loadFromCache(repoPath, filters);
    if (cached) return { state, data: cached };
    const expired = {
      ...state,
      status: "error",
      code: "CACHE_EXPIRED",
      message: "Saved analysis expired. Please analyze again.",
      updatedAt: Date.now(),
      completedAt: Date.now(),
    };
    await writeAnalysisState(repoPath, expired);
    return { state: expired, data: null };
  }

  return { state, data: null };
}
