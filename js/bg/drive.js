import { parseJSONSafe, normalizeTimestampMap } from "./filter-utils.js";
import { storageGet, storageSet, storageRemove } from "./storage.js";

// ─── Drive Constants ───────────────────────────────────────────
export const DRIVE_SYNC_CONFIG_KEY = "driveSyncConfig";
export const DRIVE_SYNC_STATE_KEY = "driveSyncState";
export const DRIVE_SYNC_AUTH_CACHE_KEY = "driveSyncAuthCache";
export const DRIVE_KEY_META_KEY = "__driveKeyUpdatedAt";
export const DRIVE_KEY_TOMBSTONES_KEY = "__driveKeyTombstones";
const DRIVE_SYNC_FILE_NAME = "githublinescope-sync.json";
const DRIVE_PUSH_DEBOUNCE_MS = 1200;
const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const DRIVE_TOKEN_EXPIRY_SAFETY_MS = 60 * 1000;

const DEFAULT_DRIVE_SYNC_CONFIG = {
  enabled: false,
  driveFileId: null,
  oauthClientId: null,
  syncGithubToken: false,
  accountEmail: null,
  lastPullAt: null,
  lastPushAt: null,
  pollMs: 30000,
};
const DEFAULT_DRIVE_SYNC_STATE = { status: "idle", lastError: null };

export const DRIVE_SYNC_EXCLUDED_KEYS = new Set([
  DRIVE_SYNC_CONFIG_KEY,
  DRIVE_SYNC_STATE_KEY,
  DRIVE_SYNC_AUTH_CACHE_KEY,
  DRIVE_KEY_META_KEY,
  DRIVE_KEY_TOMBSTONES_KEY,
]);

// ─── Drive Mutable State ───────────────────────────────────────
export let suppressDriveLocalChangeTracking = false;
let drivePushTimer = null;
export let driveSyncInFlight = false;
export let driveSyncPushQueued = false;
export let driveSyncConfigCache = { ...DEFAULT_DRIVE_SYNC_CONFIG };

// ─── Normalizers ───────────────────────────────────────────────
function normalizeDriveSyncConfig(raw = {}) {
  const base =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? raw
      : DEFAULT_DRIVE_SYNC_CONFIG;
  const pollMs = Number(base.pollMs);
  return {
    enabled: Boolean(base.enabled),
    driveFileId:
      typeof base.driveFileId === "string" && base.driveFileId.trim()
        ? base.driveFileId.trim()
        : null,
    oauthClientId:
      typeof base.oauthClientId === "string" && base.oauthClientId.trim()
        ? base.oauthClientId.trim()
        : null,
    syncGithubToken: Boolean(base.syncGithubToken),
    accountEmail:
      typeof base.accountEmail === "string" && base.accountEmail.trim()
        ? base.accountEmail.trim()
        : null,
    lastPullAt:
      Number.isFinite(Number(base.lastPullAt)) && Number(base.lastPullAt) > 0
        ? Number(base.lastPullAt)
        : null,
    lastPushAt:
      Number.isFinite(Number(base.lastPushAt)) && Number(base.lastPushAt) > 0
        ? Number(base.lastPushAt)
        : null,
    pollMs:
      Number.isFinite(pollMs) && pollMs >= 5000 ? Math.round(pollMs) : 30000,
  };
}

function normalizeDriveSyncState(raw = {}) {
  const base =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? raw
      : DEFAULT_DRIVE_SYNC_STATE;
  const allowed = new Set(["idle", "syncing", "error", "offline"]);
  const status = allowed.has(base.status) ? base.status : "idle";
  const lastError =
    typeof base.lastError === "string" && base.lastError.trim()
      ? base.lastError.trim()
      : null;
  return { status, lastError };
}

function normalizeDriveAuthCache(raw = {}) {
  const base = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const accessToken =
    typeof base.accessToken === "string" && base.accessToken.trim()
      ? base.accessToken.trim()
      : null;
  const expiresAt = Number(base.expiresAt);
  const tokenType =
    typeof base.tokenType === "string" && base.tokenType.trim()
      ? base.tokenType.trim()
      : "Bearer";
  return {
    accessToken,
    expiresAt: Number.isFinite(expiresAt) && expiresAt > 0 ? expiresAt : 0,
    tokenType,
  };
}

// ─── Config / State Accessors ──────────────────────────────────
export async function getDriveSyncConfig() {
  const result = await storageGet(DRIVE_SYNC_CONFIG_KEY);
  const normalized = normalizeDriveSyncConfig(result[DRIVE_SYNC_CONFIG_KEY]);
  driveSyncConfigCache = normalized;
  return normalized;
}

export async function setDriveSyncConfig(partial) {
  const current = await getDriveSyncConfig();
  const next = normalizeDriveSyncConfig({ ...current, ...(partial || {}) });
  await storageSet({ [DRIVE_SYNC_CONFIG_KEY]: next });
  driveSyncConfigCache = next;
  return next;
}

export async function getDriveSyncState() {
  const result = await storageGet(DRIVE_SYNC_STATE_KEY);
  return normalizeDriveSyncState(result[DRIVE_SYNC_STATE_KEY]);
}

async function setDriveSyncState(partial) {
  const current = await getDriveSyncState();
  const next = normalizeDriveSyncState({ ...current, ...(partial || {}) });
  await storageSet({ [DRIVE_SYNC_STATE_KEY]: next });
  return next;
}

async function getDriveSyncAuthCache() {
  const result = await storageGet(DRIVE_SYNC_AUTH_CACHE_KEY);
  return normalizeDriveAuthCache(result[DRIVE_SYNC_AUTH_CACHE_KEY]);
}

async function setDriveSyncAuthCache(partial) {
  const current = await getDriveSyncAuthCache();
  const next = normalizeDriveAuthCache({ ...current, ...(partial || {}) });
  await storageSet({ [DRIVE_SYNC_AUTH_CACHE_KEY]: next });
  return next;
}

async function clearDriveSyncAuthCache() {
  await storageRemove([DRIVE_SYNC_AUTH_CACHE_KEY]);
}

// ─── Sync Key Helpers ──────────────────────────────────────────
export function shouldExcludeFromDriveSyncKey(key) {
  if (DRIVE_SYNC_EXCLUDED_KEYS.has(key)) return true;
  if (key === "githubToken" && !driveSyncConfigCache.syncGithubToken)
    return true;
  return false;
}

export async function initializeDriveSyncConfigCache() {
  try {
    await getDriveSyncConfig();
  } catch {
    driveSyncConfigCache = { ...DEFAULT_DRIVE_SYNC_CONFIG };
  }
}

// ─── Sync State Wrapper ────────────────────────────────────────
function isDriveOfflineError(error) {
  const text = String(error?.message || "").toLowerCase();
  return (
    text.includes("network") ||
    text.includes("failed to fetch") ||
    text.includes("offline") ||
    error?.status === 0
  );
}

async function withDriveSyncState(task) {
  await setDriveSyncState({ status: "syncing", lastError: null });
  try {
    const result = await task();
    await setDriveSyncState({ status: "idle", lastError: null });
    return result;
  } catch (error) {
    const nextStatus = isDriveOfflineError(error) ? "offline" : "error";
    await setDriveSyncState({
      status: nextStatus,
      lastError: error?.message || "Drive sync failed.",
    });
    throw error;
  }
}

// ─── OAuth / Auth ──────────────────────────────────────────────
function normalizeOAuthClientId(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function launchWebAuthFlow(url, interactive = false) {
  return new Promise((resolve, reject) => {
    chrome.identity.launchWebAuthFlow({ url, interactive }, (redirectedTo) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!redirectedTo) {
        reject(
          new Error(
            "Google authentication flow did not return a redirect URL.",
          ),
        );
        return;
      }
      resolve(redirectedTo);
    });
  });
}

function parseUrlFragmentParams(url) {
  const hash = String(url || "").split("#")[1] || "";
  const params = new URLSearchParams(hash);
  return {
    accessToken: params.get("access_token") || "",
    expiresIn: Number(params.get("expires_in") || 3600),
    tokenType: params.get("token_type") || "Bearer",
    error: params.get("error") || "",
    errorDescription: params.get("error_description") || "",
  };
}

function buildGoogleOAuthUrl(clientId, { interactive }) {
  const redirectUri = chrome.identity.getRedirectURL("google-drive-sync");
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "token",
    scope: GOOGLE_DRIVE_SCOPE,
    include_granted_scopes: "true",
    prompt: interactive ? "consent" : "none",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`;
}

async function resolveDriveOAuthClientId(overrideClientId = "") {
  const direct = normalizeOAuthClientId(overrideClientId);
  if (direct) return direct;
  const config = await getDriveSyncConfig();
  return normalizeOAuthClientId(config.oauthClientId);
}

async function requestGoogleAuthTokenWithWebFlow({ interactive, clientId }) {
  const authUrl = buildGoogleOAuthUrl(clientId, { interactive });
  const redirectedUrl = await launchWebAuthFlow(authUrl, interactive);
  const parsed = parseUrlFragmentParams(redirectedUrl);

  if (parsed.error) {
    const details = parsed.errorDescription
      ? `${parsed.error}: ${parsed.errorDescription}`
      : parsed.error;
    throw new Error(`Google authentication failed: ${details}`);
  }
  if (!parsed.accessToken) {
    throw new Error("Google authentication did not return an access token.");
  }

  const expiresInMs =
    Number.isFinite(parsed.expiresIn) && parsed.expiresIn > 0
      ? parsed.expiresIn * 1000
      : 3600 * 1000;
  const expiresAt = Date.now() + expiresInMs;
  await setDriveSyncAuthCache({
    accessToken: parsed.accessToken,
    expiresAt,
    tokenType: parsed.tokenType || "Bearer",
  });
  return parsed.accessToken;
}

async function getGoogleAuthToken(interactive = false, overrideClientId = "") {
  const clientId = await resolveDriveOAuthClientId(overrideClientId);
  if (!clientId) {
    throw new Error(
      "Google OAuth Client ID is missing. Set it in Settings > Google Drive Sync.",
    );
  }

  const cached = await getDriveSyncAuthCache();
  if (
    cached.accessToken &&
    Number(cached.expiresAt) > Date.now() + DRIVE_TOKEN_EXPIRY_SAFETY_MS
  ) {
    return cached.accessToken;
  }

  try {
    return await requestGoogleAuthTokenWithWebFlow({ interactive, clientId });
  } catch (error) {
    if (!interactive) {
      throw new Error(
        "Google session expired. Open Settings and click Link Drive again.",
      );
    }
    throw error;
  }
}

// ─── Google Drive API ──────────────────────────────────────────
async function googleApiFetch(url, token, options = {}) {
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(options.headers || {}),
  };
  let res;
  try {
    res = await fetch(url, { ...options, headers });
  } catch (error) {
    const err = new Error(
      `Google Drive network error: ${error?.message || "Failed to fetch."}`,
    );
    err.status = 0;
    throw err;
  }
  if (!res.ok) {
    const text = await res.text();
    const parsed = parseJSONSafe(text);
    const message =
      parsed?.error?.message ||
      parsed?.message ||
      text ||
      `Google Drive API error ${res.status}`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return res;
}

async function fetchGoogleAccountEmail(token) {
  try {
    const res = await googleApiFetch(
      "https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=" +
        encodeURIComponent(token),
      token,
      { headers: {} },
    );
    const data = await res.json();
    if (typeof data.email === "string" && data.email.trim())
      return data.email.trim();
  } catch {
    // Ignore account email lookup failures.
  }
  return null;
}

async function listDriveSyncFiles(token) {
  const query =
    "name='" +
    DRIVE_SYNC_FILE_NAME.replace(/'/g, "\\'") +
    "' and 'appDataFolder' in parents and trashed=false";
  const url =
    "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder" +
    `&q=${encodeURIComponent(query)}` +
    "&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=10";
  const res = await googleApiFetch(url, token);
  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
}

async function createDriveSyncFile(token) {
  const res = await googleApiFetch(
    "https://www.googleapis.com/drive/v3/files?fields=id",
    token,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: DRIVE_SYNC_FILE_NAME,
        parents: ["appDataFolder"],
        mimeType: "application/json",
      }),
    },
  );
  const data = await res.json();
  if (!data?.id) throw new Error("Drive sync file creation failed.");
  return data.id;
}

async function validateDriveFileId(fileId, token) {
  if (!fileId) return null;
  try {
    await googleApiFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id`,
      token,
    );
    return fileId;
  } catch (error) {
    if (Number(error?.status) === 404) return null;
    throw error;
  }
}

async function ensureDriveSyncFileId(config, token, createIfMissing = false) {
  const validated = await validateDriveFileId(config.driveFileId, token);
  if (validated) return validated;
  const files = await listDriveSyncFiles(token);
  if (files[0]?.id) return files[0].id;
  if (!createIfMissing) return null;
  return createDriveSyncFile(token);
}

async function readDriveSnapshot(fileId, token) {
  const res = await googleApiFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    token,
  );
  const text = await res.text();
  if (!text.trim()) return null;
  const parsed = parseJSONSafe(text);
  if (!parsed || typeof parsed !== "object") return null;
  return parsed;
}

async function writeDriveSnapshot(fileId, token, snapshot) {
  await googleApiFetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media`,
    token,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    },
  );
}

// ─── Snapshot Utilities ────────────────────────────────────────
async function getSyncableLocalData() {
  const all = await storageGet(null);
  const data = {};
  for (const [key, value] of Object.entries(all || {})) {
    if (shouldExcludeFromDriveSyncKey(key)) continue;
    data[key] = value;
  }
  const rawKeyUpdatedAt = normalizeTimestampMap(all?.[DRIVE_KEY_META_KEY]);
  const rawTombstones = normalizeTimestampMap(all?.[DRIVE_KEY_TOMBSTONES_KEY]);
  const keyUpdatedAt = {};
  const tombstones = {};
  for (const [key, ts] of Object.entries(rawKeyUpdatedAt)) {
    if (shouldExcludeFromDriveSyncKey(key)) continue;
    keyUpdatedAt[key] = ts;
  }
  for (const [key, ts] of Object.entries(rawTombstones)) {
    if (shouldExcludeFromDriveSyncKey(key)) continue;
    tombstones[key] = ts;
  }
  return { data, keyUpdatedAt, tombstones };
}

async function initializeLocalDriveMetadata() {
  const { data, keyUpdatedAt, tombstones } = await getSyncableLocalData();
  let changed = false;
  const now = Date.now();
  for (const key of Object.keys(data)) {
    if (
      !Number.isFinite(Number(keyUpdatedAt[key])) ||
      Number(keyUpdatedAt[key]) <= 0
    ) {
      keyUpdatedAt[key] = now;
      changed = true;
    }
    if (Object.prototype.hasOwnProperty.call(tombstones, key)) {
      delete tombstones[key];
      changed = true;
    }
  }
  if (changed) {
    suppressDriveLocalChangeTracking = true;
    try {
      await storageSet({
        [DRIVE_KEY_META_KEY]: keyUpdatedAt,
        [DRIVE_KEY_TOMBSTONES_KEY]: tombstones,
      });
    } finally {
      suppressDriveLocalChangeTracking = false;
    }
  }
}

async function buildLocalDriveSnapshot() {
  await initializeLocalDriveMetadata();
  const { data, keyUpdatedAt, tombstones } = await getSyncableLocalData();
  return { version: 1, updatedAt: Date.now(), keyUpdatedAt, tombstones, data };
}

function normalizeDriveSnapshot(raw) {
  const snap = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const data =
    snap.data && typeof snap.data === "object" && !Array.isArray(snap.data)
      ? snap.data
      : {};
  return {
    version: Number(snap.version || 1),
    updatedAt: Number(snap.updatedAt || 0) || 0,
    keyUpdatedAt: normalizeTimestampMap(snap.keyUpdatedAt),
    tombstones: normalizeTimestampMap(snap.tombstones),
    data,
  };
}

function sanitizeSnapshotForActiveSyncRules(raw) {
  const snapshot = normalizeDriveSnapshot(raw);
  const data = {},
    keyUpdatedAt = {},
    tombstones = {};
  for (const [key, value] of Object.entries(snapshot.data)) {
    if (!shouldExcludeFromDriveSyncKey(key)) data[key] = value;
  }
  for (const [key, ts] of Object.entries(snapshot.keyUpdatedAt)) {
    if (!shouldExcludeFromDriveSyncKey(key)) keyUpdatedAt[key] = ts;
  }
  for (const [key, ts] of Object.entries(snapshot.tombstones)) {
    if (!shouldExcludeFromDriveSyncKey(key)) tombstones[key] = ts;
  }
  return {
    version: snapshot.version,
    updatedAt: snapshot.updatedAt,
    data,
    keyUpdatedAt,
    tombstones,
  };
}

function chooseStateFromSnapshot(data, keyUpdatedAt, tombstones, key) {
  const valueTs = Number(keyUpdatedAt?.[key] || 0);
  const deletedTs = Number(tombstones?.[key] || 0);
  if (deletedTs > valueTs)
    return { deleted: true, ts: deletedTs, value: undefined };
  if (Object.prototype.hasOwnProperty.call(data || {}, key))
    return { deleted: false, ts: valueTs, value: data[key] };
  return { deleted: true, ts: deletedTs || valueTs || 0, value: undefined };
}

function areJsonEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeDriveSnapshots(localRaw, remoteRaw) {
  const local = normalizeDriveSnapshot(localRaw);
  const remote = normalizeDriveSnapshot(remoteRaw);
  const keys = new Set([
    ...Object.keys(local.data),
    ...Object.keys(remote.data),
    ...Object.keys(local.keyUpdatedAt),
    ...Object.keys(remote.keyUpdatedAt),
    ...Object.keys(local.tombstones),
    ...Object.keys(remote.tombstones),
  ]);

  const mergedData = {},
    mergedKeyUpdatedAt = {},
    mergedTombstones = {};
  const toSet = {},
    toRemove = [];
  let changedLocal = false,
    needsPush = false;

  for (const key of keys) {
    const localState = chooseStateFromSnapshot(
      local.data,
      local.keyUpdatedAt,
      local.tombstones,
      key,
    );
    const remoteState = chooseStateFromSnapshot(
      remote.data,
      remote.keyUpdatedAt,
      remote.tombstones,
      key,
    );

    let winner = localState;
    if (remoteState.ts > localState.ts) winner = remoteState;
    else if (localState.ts > remoteState.ts) {
      winner = localState;
      if (localState.ts > 0) needsPush = true;
    } else if (remoteState.ts > 0) winner = remoteState;

    if (winner.ts <= 0) continue;
    if (winner.deleted) {
      mergedTombstones[key] = winner.ts;
    } else {
      mergedData[key] = winner.value;
      mergedKeyUpdatedAt[key] = winner.ts;
    }

    const localExists = Object.prototype.hasOwnProperty.call(local.data, key);
    if (winner.deleted) {
      if (localExists) {
        changedLocal = true;
        toRemove.push(key);
      }
    } else if (!localExists || !areJsonEqual(local.data[key], winner.value)) {
      changedLocal = true;
      toSet[key] = winner.value;
    }
  }

  if (!areJsonEqual(local.keyUpdatedAt, mergedKeyUpdatedAt))
    changedLocal = true;
  if (!areJsonEqual(local.tombstones, mergedTombstones)) changedLocal = true;

  return {
    changedLocal,
    needsPush,
    mergedSnapshot: {
      version: Math.max(local.version || 1, remote.version || 1),
      updatedAt: Date.now(),
      keyUpdatedAt: mergedKeyUpdatedAt,
      tombstones: mergedTombstones,
      data: mergedData,
    },
    applyOps: {
      toSet,
      toRemove,
      keyUpdatedAt: mergedKeyUpdatedAt,
      tombstones: mergedTombstones,
    },
  };
}

async function applyMergedLocalData(applyOps) {
  const setPayload = {
    [DRIVE_KEY_META_KEY]: applyOps.keyUpdatedAt || {},
    [DRIVE_KEY_TOMBSTONES_KEY]: applyOps.tombstones || {},
    ...(applyOps.toSet || {}),
  };
  suppressDriveLocalChangeTracking = true;
  try {
    await storageSet(setPayload);
    if (Array.isArray(applyOps.toRemove) && applyOps.toRemove.length > 0) {
      await storageRemove(applyOps.toRemove);
    }
  } finally {
    suppressDriveLocalChangeTracking = false;
  }
}

export async function updateDriveKeyMetadata(changedKeys, removedKeys) {
  const local = await storageGet([
    DRIVE_KEY_META_KEY,
    DRIVE_KEY_TOMBSTONES_KEY,
  ]);
  const keyUpdatedAt = normalizeTimestampMap(local[DRIVE_KEY_META_KEY]);
  const tombstones = normalizeTimestampMap(local[DRIVE_KEY_TOMBSTONES_KEY]);
  const now = Date.now();
  let changed = false;

  for (const key of Array.isArray(changedKeys) ? changedKeys : []) {
    if (shouldExcludeFromDriveSyncKey(key)) continue;
    keyUpdatedAt[key] = now;
    if (Object.prototype.hasOwnProperty.call(tombstones, key))
      delete tombstones[key];
    changed = true;
  }
  for (const key of Array.isArray(removedKeys) ? removedKeys : []) {
    if (shouldExcludeFromDriveSyncKey(key)) continue;
    delete keyUpdatedAt[key];
    tombstones[key] = now;
    changed = true;
  }

  if (!changed) return;
  suppressDriveLocalChangeTracking = true;
  try {
    await storageSet({
      [DRIVE_KEY_META_KEY]: keyUpdatedAt,
      [DRIVE_KEY_TOMBSTONES_KEY]: tombstones,
    });
  } finally {
    suppressDriveLocalChangeTracking = false;
  }
}

// ─── Push / Pull ───────────────────────────────────────────────
export async function runDrivePush({
  reason = "manual_push",
  interactive = false,
  tokenOverride = "",
  createIfMissing = true,
} = {}) {
  if (driveSyncInFlight) {
    driveSyncPushQueued = true;
    return { ok: true, queued: true };
  }
  driveSyncInFlight = true;
  try {
    return await withDriveSyncState(async () => {
      const config = await getDriveSyncConfig();
      if (!config.enabled) return { ok: true, skipped: "not_linked" };
      const token =
        tokenOverride ||
        (await getGoogleAuthToken(interactive, config.oauthClientId || ""));
      const fileId = await ensureDriveSyncFileId(
        config,
        token,
        createIfMissing,
      );
      if (!fileId) return { ok: true, skipped: "missing_remote_file" };
      const snapshot = await buildLocalDriveSnapshot();
      await writeDriveSnapshot(fileId, token, snapshot);
      const nextConfig = await setDriveSyncConfig({
        driveFileId: fileId,
        lastPushAt: Date.now(),
      });
      return { ok: true, reason, config: nextConfig };
    });
  } finally {
    driveSyncInFlight = false;
    if (driveSyncPushQueued) {
      driveSyncPushQueued = false;
      scheduleDrivePush("queued_push");
    }
  }
}

export async function runDrivePull({
  reason = "manual_pull",
  interactive = false,
  tokenOverride = "",
} = {}) {
  if (driveSyncInFlight) return { ok: true, skipped: "busy" };
  driveSyncInFlight = true;
  try {
    return await withDriveSyncState(async () => {
      const config = await getDriveSyncConfig();
      if (!config.enabled) return { ok: true, skipped: "not_linked" };
      const token =
        tokenOverride ||
        (await getGoogleAuthToken(interactive, config.oauthClientId || ""));
      const fileId = await ensureDriveSyncFileId(config, token, false);
      if (!fileId) {
        const nextConfig = await setDriveSyncConfig({
          driveFileId: null,
          lastPullAt: Date.now(),
        });
        return { ok: true, reason, empty: true, config: nextConfig };
      }
      const remoteRaw = await readDriveSnapshot(fileId, token);
      if (!remoteRaw) {
        const nextConfig = await setDriveSyncConfig({
          driveFileId: fileId,
          lastPullAt: Date.now(),
        });
        return { ok: true, reason, empty: true, config: nextConfig };
      }
      const localRaw = await buildLocalDriveSnapshot();
      const remoteSnapshot = sanitizeSnapshotForActiveSyncRules(remoteRaw);
      const merged = mergeDriveSnapshots(localRaw, remoteSnapshot);
      if (merged.changedLocal) await applyMergedLocalData(merged.applyOps);
      const nextConfig = await setDriveSyncConfig({
        driveFileId: fileId,
        lastPullAt: Date.now(),
      });
      if (merged.needsPush) scheduleDrivePush("post_merge_push");
      return {
        ok: true,
        reason,
        merged: merged.changedLocal,
        needsPush: merged.needsPush,
        config: nextConfig,
      };
    });
  } finally {
    driveSyncInFlight = false;
  }
}

export function scheduleDrivePush(
  reason = "storage_change",
  delayMs = DRIVE_PUSH_DEBOUNCE_MS,
) {
  if (drivePushTimer) clearTimeout(drivePushTimer);
  drivePushTimer = setTimeout(() => {
    drivePushTimer = null;
    runDrivePush({ reason }).catch(() => {});
  }, delayMs);
}

// ─── Connect / Disconnect ──────────────────────────────────────
export async function connectDriveSync(
  overrideClientId = "",
  overrideSyncGithubToken = null,
) {
  const cleanedClientId = normalizeOAuthClientId(overrideClientId);
  const syncGithubTokenOverride =
    typeof overrideSyncGithubToken === "boolean"
      ? overrideSyncGithubToken
      : null;

  if (cleanedClientId) {
    await setDriveSyncConfig({
      oauthClientId: cleanedClientId,
      ...(syncGithubTokenOverride !== null
        ? { syncGithubToken: syncGithubTokenOverride }
        : {}),
    });
  } else if (syncGithubTokenOverride !== null) {
    await setDriveSyncConfig({ syncGithubToken: syncGithubTokenOverride });
  }
  const token = await getGoogleAuthToken(true, cleanedClientId || "");
  const accountEmail = await fetchGoogleAccountEmail(token);
  const resolvedClientId = await resolveDriveOAuthClientId();
  await setDriveSyncConfig({
    enabled: true,
    oauthClientId: cleanedClientId || resolvedClientId,
    ...(syncGithubTokenOverride !== null
      ? { syncGithubToken: syncGithubTokenOverride }
      : {}),
    accountEmail: accountEmail || null,
  });
  await initializeLocalDriveMetadata();
  const pullResult = await runDrivePull({
    reason: "connect_pull",
    interactive: false,
    tokenOverride: token,
  });
  if (pullResult?.empty) {
    await runDrivePush({
      reason: "connect_seed",
      interactive: false,
      tokenOverride: token,
      createIfMissing: true,
    });
  }
  const finalConfig = await getDriveSyncConfig();
  const finalState = await getDriveSyncState();
  return { ok: true, config: finalConfig, state: finalState };
}

export async function disconnectDriveSync() {
  if (drivePushTimer) {
    clearTimeout(drivePushTimer);
    drivePushTimer = null;
  }
  await clearDriveSyncAuthCache();
  const current = await getDriveSyncConfig();
  const next = await setDriveSyncConfig({
    enabled: false,
    driveFileId: null,
    oauthClientId: current.oauthClientId,
    accountEmail: null,
    lastPullAt: null,
    lastPushAt: null,
    pollMs: current.pollMs || DEFAULT_DRIVE_SYNC_CONFIG.pollMs,
  });
  const state = await setDriveSyncState({ status: "idle", lastError: null });
  return { ok: true, config: next, state };
}

export async function getDriveSyncStatus() {
  const config = await getDriveSyncConfig();
  const state = await getDriveSyncState();
  return { ok: true, config, state };
}

export async function getDriveDebugSyncData() {
  const config = await getDriveSyncConfig();
  const state = await getDriveSyncState();
  const all = await storageGet(null);
  const allKeys = Object.keys(all || {}).sort();
  const syncableKeys = [],
    excludedKeys = [];
  for (const key of allKeys) {
    if (shouldExcludeFromDriveSyncKey(key)) excludedKeys.push(key);
    else syncableKeys.push(key);
  }
  const keyUpdatedAtAll = normalizeTimestampMap(all?.[DRIVE_KEY_META_KEY]);
  const tombstonesAll = normalizeTimestampMap(all?.[DRIVE_KEY_TOMBSTONES_KEY]);
  const keyUpdatedAt = {},
    tombstones = {};
  for (const [key, value] of Object.entries(keyUpdatedAtAll)) {
    if (!shouldExcludeFromDriveSyncKey(key)) keyUpdatedAt[key] = value;
  }
  for (const [key, value] of Object.entries(tombstonesAll)) {
    if (!shouldExcludeFromDriveSyncKey(key)) tombstones[key] = value;
  }
  return {
    ok: true,
    debug: {
      generatedAt: Date.now(),
      config: {
        enabled: config.enabled,
        driveFileId: config.driveFileId,
        oauthClientIdSet: Boolean(config.oauthClientId),
        syncGithubToken: Boolean(config.syncGithubToken),
        accountEmail: config.accountEmail,
        pollMs: config.pollMs,
        lastPullAt: config.lastPullAt,
        lastPushAt: config.lastPushAt,
      },
      state,
      totals: {
        allKeys: allKeys.length,
        syncableKeys: syncableKeys.length,
        excludedKeys: excludedKeys.length,
      },
      keys: { syncable: syncableKeys, excluded: excludedKeys },
      keyUpdatedAt,
      tombstones,
    },
  };
}

export async function setDriveOAuthClientId(
  clientIdRaw,
  syncGithubTokenRaw = null,
) {
  const clientId = normalizeOAuthClientId(clientIdRaw);
  const current = await getDriveSyncConfig();
  const nextSyncGithubToken =
    typeof syncGithubTokenRaw === "boolean"
      ? syncGithubTokenRaw
      : current.syncGithubToken;
  const shouldClearAuthCache = clientId !== current.oauthClientId;
  if (shouldClearAuthCache) await clearDriveSyncAuthCache();

  if (!clientId) {
    const nextConfig = await setDriveSyncConfig({
      enabled: false,
      driveFileId: null,
      oauthClientId: null,
      syncGithubToken: nextSyncGithubToken,
      accountEmail: null,
      lastPullAt: null,
      lastPushAt: null,
      pollMs: current.pollMs || DEFAULT_DRIVE_SYNC_CONFIG.pollMs,
    });
    const nextState = await setDriveSyncState({
      status: "idle",
      lastError: null,
    });
    return { ok: true, config: nextConfig, state: nextState };
  }

  const nextConfig = await setDriveSyncConfig({
    oauthClientId: clientId,
    syncGithubToken: nextSyncGithubToken,
  });
  const nextState = await setDriveSyncState({
    status: "idle",
    lastError: null,
  });

  if (
    current.syncGithubToken !== nextConfig.syncGithubToken &&
    nextConfig.enabled
  ) {
    if (nextConfig.syncGithubToken) {
      const currentToken = await storageGet("githubToken");
      if (typeof currentToken.githubToken !== "undefined") {
        await updateDriveKeyMetadata(["githubToken"], []);
      }
    }
    scheduleDrivePush("sync_token_toggle");
  }

  return { ok: true, config: nextConfig, state: nextState };
}
