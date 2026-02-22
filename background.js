// ─── Imports ────────────────────────────────────────────────────
import { normalizeFilters } from "./js/bg/filter-utils.js";
import {
  DEFAULT_ANALYSIS_FILTERS,
  startAnalysisJob,
  getAnalysisStateWithData,
  serializeError,
} from "./js/bg/analysis.js";
import {
  DRIVE_SYNC_CONFIG_KEY,
  driveSyncConfigCache,
  suppressDriveLocalChangeTracking,
  initializeDriveSyncConfigCache,
  shouldExcludeFromDriveSyncKey,
  updateDriveKeyMetadata,
  scheduleDrivePush,
  getDriveSyncConfig,
  getDriveSyncStatus,
  connectDriveSync,
  disconnectDriveSync,
  runDrivePull,
  runDrivePush,
  setDriveOAuthClientId,
  getDriveDebugSyncData,
} from "./js/bg/drive.js";

// ─── Startup ────────────────────────────────────────────────────
initializeDriveSyncConfigCache();

// ─── Storage Listener ───────────────────────────────────────────
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;

  if (changes?.[DRIVE_SYNC_CONFIG_KEY]?.newValue) {
    Object.assign(
      driveSyncConfigCache,
      changes[DRIVE_SYNC_CONFIG_KEY].newValue,
    );
  }

  if (suppressDriveLocalChangeTracking) return;

  const changedKeys = [];
  const removedKeys = [];
  for (const [key, diff] of Object.entries(changes || {})) {
    if (shouldExcludeFromDriveSyncKey(key)) continue;
    if (typeof diff?.newValue === "undefined") removedKeys.push(key);
    else changedKeys.push(key);
  }

  if (changedKeys.length === 0 && removedKeys.length === 0) return;

  updateDriveKeyMetadata(changedKeys, removedKeys)
    .then(async () => {
      const config = await getDriveSyncConfig();
      if (!config.enabled) return;
      scheduleDrivePush("local_storage_changed");
    })
    .catch(() => {});
});

// ─── Message Listener ────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GET_CURRENT_TAB_URL") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      sendResponse({ url: tabs[0]?.url || "" });
    });
    return true;
  }

  if (message?.type === "START_ANALYSIS") {
    (async () => {
      try {
        const result = await startAnalysisJob({
          repoPath: message.repoPath,
          token: message.token || "",
          filters: message.filters || DEFAULT_ANALYSIS_FILTERS,
          forceRefresh: Boolean(message.forceRefresh),
        });
        sendResponse({ ok: true, ...result });
      } catch (error) {
        sendResponse({ ok: false, error: serializeError(error) });
      }
    })();
    return true;
  }

  if (message?.type === "GET_ANALYSIS_STATE") {
    (async () => {
      try {
        const result = await getAnalysisStateWithData(message.repoPath);
        sendResponse({ ok: true, ...result });
      } catch (error) {
        sendResponse({ ok: false, error: serializeError(error) });
      }
    })();
    return true;
  }

  if (message?.type === "DRIVE_CONNECT") {
    (async () => {
      try {
        const result = await connectDriveSync(
          message.oauthClientId || "",
          typeof message.syncGithubToken === "boolean"
            ? message.syncGithubToken
            : null,
        );
        sendResponse(result);
      } catch (error) {
        sendResponse({ ok: false, error: serializeError(error) });
      }
    })();
    return true;
  }

  if (message?.type === "DRIVE_DISCONNECT") {
    (async () => {
      try {
        const result = await disconnectDriveSync();
        sendResponse(result);
      } catch (error) {
        sendResponse({ ok: false, error: serializeError(error) });
      }
    })();
    return true;
  }

  if (message?.type === "DRIVE_SYNC_PULL") {
    (async () => {
      try {
        const result = await runDrivePull({
          reason: message.reason || "manual_pull",
          interactive: Boolean(message.interactive),
        });
        const status = await getDriveSyncStatus();
        sendResponse({ ok: true, result, ...status });
      } catch (error) {
        const status = await getDriveSyncStatus();
        sendResponse({ ok: false, error: serializeError(error), ...status });
      }
    })();
    return true;
  }

  if (message?.type === "DRIVE_SYNC_PUSH") {
    (async () => {
      try {
        const result = await runDrivePush({
          reason: message.reason || "manual_push",
          interactive: Boolean(message.interactive),
        });
        const status = await getDriveSyncStatus();
        sendResponse({ ok: true, result, ...status });
      } catch (error) {
        const status = await getDriveSyncStatus();
        sendResponse({ ok: false, error: serializeError(error), ...status });
      }
    })();
    return true;
  }

  if (message?.type === "DRIVE_SYNC_STATUS") {
    (async () => {
      try {
        const status = await getDriveSyncStatus();
        sendResponse(status);
      } catch (error) {
        sendResponse({ ok: false, error: serializeError(error) });
      }
    })();
    return true;
  }

  if (message?.type === "DRIVE_SET_CLIENT_ID") {
    (async () => {
      try {
        const result = await setDriveOAuthClientId(
          message.oauthClientId || "",
          typeof message.syncGithubToken === "boolean"
            ? message.syncGithubToken
            : null,
        );
        sendResponse(result);
      } catch (error) {
        sendResponse({ ok: false, error: serializeError(error) });
      }
    })();
    return true;
  }

  if (message?.type === "DRIVE_DEBUG_SYNC") {
    (async () => {
      try {
        const result = await getDriveDebugSyncData();
        sendResponse(result);
      } catch (error) {
        sendResponse({ ok: false, error: serializeError(error) });
      }
    })();
    return true;
  }

  return false;
});
