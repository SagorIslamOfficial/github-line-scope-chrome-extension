import {
  unique,
  normalizeFilters,
  compileExcludeRules,
  matchesExclude,
  getLang,
  analyzeLines,
} from "./utils.js";

// ─── GitHubApiError ────────────────────────────────────────────
export class GitHubApiError extends Error {
  constructor(message, code, status = null) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// ─── Internal Helpers ──────────────────────────────────────────
function parseJSONSafe(text) {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

function encodeGitHubPath(path) {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function decodeBase64Content(base64Value) {
  const base64 = base64Value.replace(/\n/g, "");
  try {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    try {
      return atob(base64);
    } catch {
      return null;
    }
  }
}

// ─── Core Fetch ────────────────────────────────────────────────
export async function githubFetch(path, token) {
  const headers = { Accept: "application/vnd.github.v3+json" };
  if (token) headers["Authorization"] = `token ${token}`;

  let res;
  try {
    res = await fetch(`https://api.github.com${path}`, { headers });
  } catch (error) {
    const rawMessage = error?.message || "";
    const looksLikeHeaderValueIssue =
      token && /invalid|header|character|value/i.test(rawMessage);

    if (looksLikeHeaderValueIssue) {
      throw new GitHubApiError(
        "GitHub token format looks invalid. Re-paste the token in ⚙ Settings.",
        "TOKEN_FORMAT_INVALID",
        0,
      );
    }

    throw new GitHubApiError(
      `Network error: ${rawMessage || "Failed to reach GitHub API."}`,
      "NETWORK_ERROR",
      0,
    );
  }

  if (!res.ok) {
    const err = parseJSONSafe(await res.text());
    const message = err.message || "";

    if (res.status === 404) {
      throw new GitHubApiError(
        "Repository not found or access denied.",
        "NOT_FOUND_OR_NO_ACCESS",
        404,
      );
    }
    if (res.status === 401) {
      throw new GitHubApiError(
        "Invalid or expired GitHub token. Update it in ⚙ Settings.",
        "TOKEN_INVALID",
        401,
      );
    }
    if (res.status === 403) {
      const remaining = res.headers.get("x-ratelimit-remaining");
      const isRateLimited =
        remaining === "0" || /rate limit/i.test(message || "");

      if (isRateLimited) {
        throw new GitHubApiError(
          "GitHub API rate limit reached (60 req/hr without a token). Add a token in ⚙ Settings to raise the limit to 5,000/hr.",
          "RATE_LIMIT",
          403,
        );
      }
      throw new GitHubApiError(
        message || "GitHub API access forbidden (403).",
        "FORBIDDEN",
        403,
      );
    }
    throw new GitHubApiError(
      message || `GitHub API error ${res.status}`,
      "GITHUB_API_ERROR",
      res.status,
    );
  }
  return res.json();
}

// ─── Raw Content Fetch ─────────────────────────────────────────
async function fetchRawContent(url, token = "", filePath = "") {
  const headers = {};
  if (token) headers["Authorization"] = `token ${token}`;
  let res;
  try {
    res = await fetch(url, { headers });
  } catch (error) {
    throw new GitHubApiError(
      `Network error while fetching file${filePath ? `: ${filePath}` : ""}. ${error.message}`,
      "FILE_FETCH_FAILED",
      0,
    );
  }

  if (!res.ok) {
    throw new GitHubApiError(
      `Failed to fetch file content (${res.status})${filePath ? `: ${filePath}` : ""}`,
      "FILE_FETCH_FAILED",
      res.status,
    );
  }

  return res.text();
}

// ─── File Content ──────────────────────────────────────────────
export async function fetchFileContent(owner, repo, filePath, branch, token) {
  const encodedPath = encodeGitHubPath(filePath);
  const encodedRef = encodeURIComponent(branch);

  if (token) {
    const contentData = await githubFetch(
      `/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodedRef}`,
      token,
    );

    if (contentData.content && contentData.encoding === "base64") {
      const decoded = decodeBase64Content(contentData.content);
      if (decoded !== null) return decoded;
      throw new GitHubApiError(
        `Failed to decode file content: ${filePath}`,
        "FILE_DECODE_FAILED",
      );
    }

    if (contentData.download_url) {
      return fetchRawContent(contentData.download_url, token, filePath);
    }

    throw new GitHubApiError(
      `No content returned for file: ${filePath}`,
      "FILE_CONTENT_MISSING",
    );
  }

  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodedRef}/${encodedPath}`;
  return fetchRawContent(rawUrl, "", filePath);
}

// ─── Gitignore ─────────────────────────────────────────────────
export async function fetchRootGitignore(repoPath, token) {
  const [owner, repo] = repoPath.split("/");
  const repoInfo = await githubFetch(`/repos/${owner}/${repo}`, token);
  return fetchFileContent(
    owner,
    repo,
    ".gitignore",
    repoInfo.default_branch,
    token,
  );
}

// ─── Branches ──────────────────────────────────────────────────
export async function fetchRepoBranches(owner, repo, token) {
  const branchNames = [];
  for (let page = 1; page <= 5; page++) {
    const data = await githubFetch(
      `/repos/${owner}/${repo}/branches?per_page=100&page=${page}`,
      token,
    );
    if (!Array.isArray(data) || data.length === 0) break;
    for (const item of data) {
      const name = String(item?.name || "").trim();
      if (name) branchNames.push(name);
    }
    if (data.length < 100) break;
  }
  return unique(branchNames);
}

// ─── Branch Compare ────────────────────────────────────────────
export async function fetchRepoBranchCompare(
  owner,
  repo,
  sourceBranch,
  targetBranch,
  token,
) {
  const baseRef = encodeURIComponent(sourceBranch);
  const headRef = encodeURIComponent(targetBranch);
  return githubFetch(
    `/repos/${owner}/${repo}/compare/${baseRef}...${headRef}`,
    token,
  );
}

// ─── Tree ──────────────────────────────────────────────────────
async function getAllFiles(owner, repo, treeSha, token) {
  const data = await githubFetch(
    `/repos/${owner}/${repo}/git/trees/${treeSha}?recursive=1`,
    token,
  );
  if (data.truncated) {
    throw new GitHubApiError(
      "Git tree response was truncated. Full no-skip analysis is not possible for this repository.",
      "TREE_TRUNCATED",
    );
  }
  return (data.tree || []).filter((item) => item.type === "blob");
}

// ─── Concurrent Mapper ─────────────────────────────────────────
async function mapWithConcurrency(items, limit, mapper) {
  const workerCount = Math.min(limit, items.length);
  let currentIndex = 0;

  const workers = Array.from({ length: workerCount }, async () => {
    while (currentIndex < items.length) {
      const index = currentIndex++;
      await mapper(items[index], index);
    }
  });

  await Promise.all(workers);
}

// ─── Full Repo Analysis ────────────────────────────────────────
export async function analyzeRepo(
  repoPath,
  token,
  filters,
  branchOverride = "",
) {
  const [owner, repo] = repoPath.split("/");
  const normalizedFilters = normalizeFilters(filters);

  const repoInfo = await githubFetch(`/repos/${owner}/${repo}`, token);
  const branchToAnalyze =
    String(branchOverride || "").trim() || repoInfo.default_branch || "main";
  const encodedBranch = encodeURIComponent(branchToAnalyze);

  const branchData = await githubFetch(
    `/repos/${owner}/${repo}/branches/${encodedBranch}`,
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

  await mapWithConcurrency(filesToFetch, 8, async (file) => {
    const lang = getLang(file.path) || "Other";

    const content = await fetchFileContent(
      owner,
      repo,
      file.path,
      branchToAnalyze,
      token,
    );

    const metrics = analyzeLines(content, lang);
    fileResults.push({ path: file.path, lang, ...metrics });

    totalLines += metrics.total;
    totalCode += metrics.code;
    totalComments += metrics.comments;
    totalBlank += metrics.blank;

    if (!langMetrics[lang]) {
      langMetrics[lang] = {
        total: 0,
        code: 0,
        comments: 0,
        blank: 0,
        files: 0,
      };
    }
    langMetrics[lang].total += metrics.total;
    langMetrics[lang].code += metrics.code;
    langMetrics[lang].comments += metrics.comments;
    langMetrics[lang].blank += metrics.blank;
    langMetrics[lang].files++;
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
    analyzedBranch: branchToAnalyze,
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
