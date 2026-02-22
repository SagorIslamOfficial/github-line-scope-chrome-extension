import { DRIVE_SYNC_POLL_MIN_MS } from "../constants.js";
import { formatRelativeTime, copyTextToClipboard } from "../utils.js";

// ─── Drive-Sync View ──────────────────────────────────────────
// ctx: { sendRuntimeMessage(msg), toBackgroundError(raw), onAfterPull() }
export function initDriveSyncView(ctx) {
  const driveSyncStatusText = document.getElementById("driveSyncStatusText");
  const driveSyncStatusMeta = document.getElementById("driveSyncStatusMeta");
  const driveOAuthClientIdInput = document.getElementById("driveOAuthClientId");
  const driveSyncGithubTokenToggle = document.getElementById(
    "driveSyncGithubToken",
  );
  const driveSaveClientIdBtn = document.getElementById("driveSaveClientIdBtn");
  const driveConnectBtn = document.getElementById("driveConnectBtn");
  const driveDisconnectBtn = document.getElementById("driveDisconnectBtn");
  const driveSyncNowBtn = document.getElementById("driveSyncNowBtn");
  const driveDebugOutput = document.getElementById("driveDebugOutput");
  const driveDebugRefreshBtn = document.getElementById("driveDebugRefreshBtn");
  const driveDebugCopyBtn = document.getElementById("driveDebugCopyBtn");

  let driveSyncPollTimer = null;
  let driveSyncPollMs = 30000;
  let driveSyncLinked = false;
  let driveSyncPullInFlight = false;
  let driveLastPullRequestAt = 0;
  let driveUiRefreshInFlight = false;
  let driveSyncStatusSnapshot = { config: {}, state: {} };
  let driveDebugLastText = "";

  // ─── Helpers ─────────────────────────────────────────────────
  function normalizeDriveSyncStatus(payload) {
    const configRaw = payload?.config || {};
    const stateRaw = payload?.state || {};
    const pollMs = Number(configRaw.pollMs);
    const config = {
      enabled: Boolean(configRaw.enabled),
      driveFileId:
        typeof configRaw.driveFileId === "string" &&
        configRaw.driveFileId.trim()
          ? configRaw.driveFileId.trim()
          : null,
      oauthClientId:
        typeof configRaw.oauthClientId === "string" &&
        configRaw.oauthClientId.trim()
          ? configRaw.oauthClientId.trim()
          : null,
      syncGithubToken: Boolean(configRaw.syncGithubToken),
      accountEmail:
        typeof configRaw.accountEmail === "string" &&
        configRaw.accountEmail.trim()
          ? configRaw.accountEmail.trim()
          : null,
      lastPullAt:
        Number.isFinite(Number(configRaw.lastPullAt)) &&
        Number(configRaw.lastPullAt) > 0
          ? Number(configRaw.lastPullAt)
          : null,
      lastPushAt:
        Number.isFinite(Number(configRaw.lastPushAt)) &&
        Number(configRaw.lastPushAt) > 0
          ? Number(configRaw.lastPushAt)
          : null,
      pollMs:
        Number.isFinite(pollMs) && pollMs >= DRIVE_SYNC_POLL_MIN_MS
          ? Math.round(pollMs)
          : 30000,
    };
    const allowed = new Set(["idle", "syncing", "error", "offline"]);
    const state = {
      status: allowed.has(stateRaw.status) ? stateRaw.status : "idle",
      lastError:
        typeof stateRaw.lastError === "string" && stateRaw.lastError.trim()
          ? stateRaw.lastError.trim()
          : null,
    };
    return { config, state };
  }

  function stopDriveSyncPolling() {
    if (!driveSyncPollTimer) return;
    clearTimeout(driveSyncPollTimer);
    driveSyncPollTimer = null;
  }

  function scheduleDriveSyncPolling() {
    stopDriveSyncPolling();
    if (!driveSyncLinked) return;
    driveSyncPollTimer = setTimeout(() => {
      requestDriveSyncStatus({
        pull: true,
        reason: "poll",
        minIntervalMs: Math.min(5000, Math.max(1500, driveSyncPollMs / 2)),
      }).catch(() => {});
    }, driveSyncPollMs);
  }

  function setDriveDebugOutput(text, color = "") {
    if (!driveDebugOutput) return;
    driveDebugOutput.textContent = text;
    driveDebugOutput.style.color = color || "";
  }

  // ─── Render / Status ─────────────────────────────────────────
  function renderDriveSyncStatus(payload) {
    const normalized = normalizeDriveSyncStatus(payload);
    driveSyncStatusSnapshot = {
      config: { ...normalized.config },
      state: { ...normalized.state },
    };
    driveSyncLinked = normalized.config.enabled;
    driveSyncPollMs = normalized.config.pollMs;
    const syncing = normalized.state.status === "syncing";
    const typedClientId = (driveOAuthClientIdInput?.value || "").trim();
    const hasStoredClientId = Boolean(normalized.config.oauthClientId);
    const hasClientId = hasStoredClientId || Boolean(typedClientId);
    const syncGithubTokenEnabled = Boolean(normalized.config.syncGithubToken);
    const lastPullLabel = normalized.config.lastPullAt
      ? formatRelativeTime(normalized.config.lastPullAt)
      : "never";
    const lastPushLabel = normalized.config.lastPushAt
      ? formatRelativeTime(normalized.config.lastPushAt)
      : "never";

    if (
      driveOAuthClientIdInput &&
      document.activeElement !== driveOAuthClientIdInput
    ) {
      driveOAuthClientIdInput.value = normalized.config.oauthClientId || "";
    }
    if (
      driveSyncGithubTokenToggle &&
      document.activeElement !== driveSyncGithubTokenToggle
    ) {
      driveSyncGithubTokenToggle.checked = syncGithubTokenEnabled;
    }

    if (driveSyncStatusText) {
      if (!hasClientId) {
        driveSyncStatusText.textContent = "Google OAuth Client ID is required.";
        driveSyncStatusText.style.color = "var(--warning)";
      } else if (!hasStoredClientId) {
        driveSyncStatusText.textContent =
          "OAuth Client ID ready. Click Link Drive.";
        driveSyncStatusText.style.color = "var(--primary)";
      } else if (!normalized.config.enabled) {
        driveSyncStatusText.textContent =
          "Not linked. Local-only storage is active.";
        driveSyncStatusText.style.color = "var(--text)";
      } else if (normalized.state.status === "syncing") {
        driveSyncStatusText.textContent = "Google Drive sync in progress...";
        driveSyncStatusText.style.color = "var(--primary)";
      } else if (normalized.state.status === "offline") {
        driveSyncStatusText.textContent =
          "Google Drive is offline right now. Local data is still available.";
        driveSyncStatusText.style.color = "var(--warning)";
      } else if (normalized.state.status === "error") {
        driveSyncStatusText.textContent = "Google Drive sync error.";
        driveSyncStatusText.style.color = "var(--error)";
      } else {
        driveSyncStatusText.textContent = normalized.config.accountEmail
          ? `Linked: ${normalized.config.accountEmail}`
          : "Linked to Google Drive appDataFolder.";
        driveSyncStatusText.style.color = "var(--success)";
      }
    }

    if (driveSyncStatusMeta) {
      if (!hasClientId) {
        driveSyncStatusMeta.textContent =
          "Paste your Google OAuth Client ID, save it, then click Link Drive.";
      } else if (!hasStoredClientId) {
        driveSyncStatusMeta.textContent =
          "You entered a client ID. Save it or click Link Drive to use it now.";
      } else if (!normalized.config.enabled) {
        driveSyncStatusMeta.textContent =
          "Link Google Drive to sync analysis and settings across devices.";
      } else if (normalized.state.lastError) {
        driveSyncStatusMeta.textContent = `${normalized.state.lastError} · Pull ${lastPullLabel} · Push ${lastPushLabel}`;
      } else {
        driveSyncStatusMeta.textContent = `Pull ${lastPullLabel} · Push ${lastPushLabel} · Poll ${Math.round(driveSyncPollMs / 1000)}s · GitHub token sync ${syncGithubTokenEnabled ? "on" : "off"}`;
      }
    }

    if (driveSaveClientIdBtn) driveSaveClientIdBtn.disabled = syncing;
    if (driveSyncGithubTokenToggle)
      driveSyncGithubTokenToggle.disabled = syncing;
    if (driveConnectBtn) {
      driveConnectBtn.disabled = syncing || !hasClientId;
      driveConnectBtn.textContent = normalized.config.enabled
        ? "Relink Drive"
        : "Link Drive";
    }
    if (driveDisconnectBtn)
      driveDisconnectBtn.disabled = syncing || !normalized.config.enabled;
    if (driveSyncNowBtn)
      driveSyncNowBtn.disabled = syncing || !normalized.config.enabled;

    scheduleDriveSyncPolling();
    return normalized;
  }

  async function loadDriveDebugSync() {
    setDriveDebugOutput("Loading...");
    const response = await ctx.sendRuntimeMessage({ type: "DRIVE_DEBUG_SYNC" });
    if (!response?.ok)
      throw ctx.toBackgroundError(
        response?.error || { message: "Debug sync read failed." },
      );
    const debug = response.debug || {};
    const text = JSON.stringify(debug, null, 2);
    driveDebugLastText = text;
    setDriveDebugOutput(text);
    return debug;
  }

  async function requestDriveSyncStatus({
    pull = false,
    reason = "status",
    minIntervalMs = 0,
  } = {}) {
    const now = Date.now();
    if (pull && driveSyncPullInFlight) return null;
    if (
      pull &&
      minIntervalMs > 0 &&
      now - driveLastPullRequestAt < minIntervalMs
    )
      return null;

    const message = pull
      ? { type: "DRIVE_SYNC_PULL", reason }
      : { type: "DRIVE_SYNC_STATUS" };

    try {
      if (pull) {
        driveSyncPullInFlight = true;
        driveLastPullRequestAt = now;
      }
      const response = await ctx.sendRuntimeMessage(message);
      if (!response?.ok)
        throw ctx.toBackgroundError(
          response?.error || { message: "Drive sync request failed." },
        );
      const rendered = renderDriveSyncStatus(response);
      if (pull && response?.result?.merged) {
        if (!driveUiRefreshInFlight) {
          driveUiRefreshInFlight = true;
          try {
            await ctx.onAfterPull();
          } finally {
            driveUiRefreshInFlight = false;
          }
        }
      }
      return rendered;
    } catch (error) {
      if (driveSyncStatusText) {
        driveSyncStatusText.textContent =
          "Unable to read Google Drive sync status.";
        driveSyncStatusText.style.color = "var(--error)";
      }
      if (driveSyncStatusMeta)
        driveSyncStatusMeta.textContent =
          error?.message || "Unknown Drive sync error.";
      throw error;
    } finally {
      if (pull) driveSyncPullInFlight = false;
    }
  }

  async function runDriveManualSync() {
    const pullResponse = await ctx.sendRuntimeMessage({
      type: "DRIVE_SYNC_PULL",
      reason: "manual_sync_pull",
    });
    if (!pullResponse?.ok)
      throw ctx.toBackgroundError(
        pullResponse?.error || { message: "Drive pull failed." },
      );
    const pushResponse = await ctx.sendRuntimeMessage({
      type: "DRIVE_SYNC_PUSH",
      reason: "manual_sync_push",
    });
    if (!pushResponse?.ok)
      throw ctx.toBackgroundError(
        pushResponse?.error || { message: "Drive push failed." },
      );
    renderDriveSyncStatus(pushResponse);
  }

  // ─── Event Listeners ─────────────────────────────────────────
  driveOAuthClientIdInput?.addEventListener("input", () => {
    renderDriveSyncStatus(driveSyncStatusSnapshot);
  });

  driveSyncGithubTokenToggle?.addEventListener("change", () => {
    renderDriveSyncStatus(driveSyncStatusSnapshot);
  });

  driveSaveClientIdBtn?.addEventListener("click", async () => {
    try {
      const oauthClientId = (driveOAuthClientIdInput?.value || "").trim();
      const response = await ctx.sendRuntimeMessage({
        type: "DRIVE_SET_CLIENT_ID",
        oauthClientId,
        syncGithubToken: Boolean(driveSyncGithubTokenToggle?.checked),
      });
      if (!response?.ok)
        throw ctx.toBackgroundError(
          response?.error || { message: "Unable to save client ID." },
        );
      renderDriveSyncStatus(response);
      await loadDriveDebugSync().catch(() => {});
    } catch (error) {
      if (driveSyncStatusText) {
        driveSyncStatusText.textContent = "Unable to save OAuth Client ID.";
        driveSyncStatusText.style.color = "var(--error)";
      }
      if (driveSyncStatusMeta)
        driveSyncStatusMeta.textContent =
          error?.message || "Client ID save failed.";
    }
  });

  driveConnectBtn?.addEventListener("click", async () => {
    try {
      const response = await ctx.sendRuntimeMessage({
        type: "DRIVE_CONNECT",
        oauthClientId: (driveOAuthClientIdInput?.value || "").trim(),
        syncGithubToken: Boolean(driveSyncGithubTokenToggle?.checked),
      });
      if (!response?.ok)
        throw ctx.toBackgroundError(
          response?.error || { message: "Drive link failed." },
        );
      renderDriveSyncStatus(response);
      await loadDriveDebugSync().catch(() => {});
      await requestDriveSyncStatus({
        pull: true,
        reason: "connect_post_pull",
        minIntervalMs: 0,
      }).catch(() => {});
    } catch (error) {
      if (driveSyncStatusText) {
        driveSyncStatusText.textContent = "Unable to link Google Drive.";
        driveSyncStatusText.style.color = "var(--error)";
      }
      if (driveSyncStatusMeta)
        driveSyncStatusMeta.textContent =
          error?.message || "Drive connect failed.";
    }
  });

  driveDisconnectBtn?.addEventListener("click", async () => {
    try {
      const response = await ctx.sendRuntimeMessage({
        type: "DRIVE_DISCONNECT",
      });
      if (!response?.ok)
        throw ctx.toBackgroundError(
          response?.error || { message: "Drive disconnect failed." },
        );
      renderDriveSyncStatus(response);
      await loadDriveDebugSync().catch(() => {});
    } catch (error) {
      if (driveSyncStatusText) {
        driveSyncStatusText.textContent = "Unable to disconnect Google Drive.";
        driveSyncStatusText.style.color = "var(--error)";
      }
      if (driveSyncStatusMeta)
        driveSyncStatusMeta.textContent =
          error?.message || "Drive disconnect failed.";
    }
  });

  driveSyncNowBtn?.addEventListener("click", async () => {
    try {
      await runDriveManualSync();
      await loadDriveDebugSync().catch(() => {});
      await requestDriveSyncStatus({
        pull: true,
        reason: "manual_sync_complete",
        minIntervalMs: 0,
      }).catch(() => {});
    } catch (error) {
      if (driveSyncStatusText) {
        driveSyncStatusText.textContent = "Manual sync failed.";
        driveSyncStatusText.style.color = "var(--error)";
      }
      if (driveSyncStatusMeta)
        driveSyncStatusMeta.textContent =
          error?.message || "Drive sync failed.";
    }
  });

  driveDebugRefreshBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await loadDriveDebugSync();
    } catch (error) {
      setDriveDebugOutput(
        `Unable to load sync debug data.\n${error?.message || "Unknown error."}`,
        "var(--error)",
      );
    }
  });

  driveDebugCopyBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const text = driveDebugLastText || driveDebugOutput?.textContent || "";
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    const original = driveDebugCopyBtn.textContent;
    driveDebugCopyBtn.textContent = ok ? "Copied" : "Copy failed";
    setTimeout(() => {
      if (driveDebugCopyBtn.textContent !== original)
        driveDebugCopyBtn.textContent = original || "Copy";
    }, 1200);
  });

  window.addEventListener("beforeunload", () => stopDriveSyncPolling());

  return {
    renderDriveSyncStatus,
    requestDriveSyncStatus,
    loadDriveDebugSync,
    stopDriveSyncPolling,
  };
}
