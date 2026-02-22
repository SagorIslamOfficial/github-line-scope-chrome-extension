import { shortenMessage } from "./filter-utils.js";

const NOTIFICATION_ICON = "icons/icon128.png";

export async function createNotification(title, message) {
  const id = `analysis_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const options = {
    type: "basic",
    iconUrl: NOTIFICATION_ICON,
    title,
    message: shortenMessage(message),
    priority: 1,
  };
  try {
    await new Promise((resolve, reject) => {
      chrome.notifications.create(id, options, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      });
    });
  } catch {
    // Ignore notification failures to avoid blocking analysis flow.
  }
}

export async function notifyAnalysisSuccess(repoPath, data, fromCache = false) {
  const analyzed = Number(data?.filesAnalyzed || 0);
  const inTree = Number(data?.filesInTree || analyzed);
  const excluded = Number(data?.filesExcluded || 0);
  const detail = data?.applyExcludesUsed
    ? `${analyzed}/${inTree} files (${excluded} excluded)`
    : `${analyzed}/${inTree} files`;
  const cacheNote = fromCache ? " (from cache)" : "";
  await createNotification(
    "GithubLineScope: Analysis Complete",
    `${repoPath}: ${detail}${cacheNote}.`,
  );
}

export async function notifyAnalysisError(repoPath, errorLike) {
  const message = errorLike?.message || "Analysis failed.";
  await createNotification(
    "GithubLineScope: Analysis Failed",
    `${repoPath}: ${message}`,
  );
}
