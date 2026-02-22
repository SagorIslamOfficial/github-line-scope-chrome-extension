import {
  parseJSONSafe,
  encodeGitHubPath,
  decodeBase64Content,
} from "./filter-utils.js";

export class GitHubApiError extends Error {
  constructor(message, code, status = null) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function githubFetch(path, token) {
  const headers = { Accept: "application/vnd.github.v3+json" };
  if (token) headers.Authorization = `token ${token}`;

  let res;
  try {
    res = await fetch(`https://api.github.com${path}`, { headers });
  } catch (error) {
    const rawMessage = error?.message || "";
    const looksLikeHeaderValueIssue =
      token && /invalid|header|character|value/i.test(rawMessage);
    if (looksLikeHeaderValueIssue) {
      throw new GitHubApiError(
        "GitHub token format looks invalid. Re-paste the token in settings.",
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
        "Invalid or expired GitHub token.",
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
          "GitHub API rate limit reached.",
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

export async function fetchRawContent(url, token = "", filePath = "") {
  const headers = {};
  if (token) headers.Authorization = `token ${token}`;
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

export async function getAllFiles(owner, repo, treeSha, token) {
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

export async function mapWithConcurrency(items, limit, mapper) {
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
