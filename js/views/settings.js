import {
  PRESET_RULE_PACKS,
  SETTINGS_NODE_MODULES_PATTERNS,
  SETTINGS_VENDOR_PATTERNS,
  SETTINGS_BUILD_PATTERNS,
  SETTINGS_TEST_PATTERNS,
  SETTINGS_MINIFIED_PATTERNS,
  SETTINGS_HIDDEN_PATTERNS,
} from "../constants.js";
import {
  normalizeSettingsFilterPreferences,
  buildFiltersFromSettingsPreferences,
  normalizeFilters,
  applyUiTheme,
  formatSavedTimeLabel,
  parseGitignoreToFilters,
  parseRepoInput,
  normalizeRepoKey,
} from "../utils.js";
import {
  getAnalysisFilters,
  saveAnalysisFilters,
  getRepoProfileFilters,
  saveRepoProfileFilters,
  deleteRepoProfileFilters,
  getSettingsFilterPreferences,
  saveSettingsFilterPreferences,
  getToken,
} from "../storage.js";
import { fetchRootGitignore } from "../api.js";

// ─── Settings View ────────────────────────────────────────────
// ctx: {
//   renderFilterSettings(filters, opts),
//   setExcludeModeStatus(filters),
//   getEditorDraftFilters(),
//   getSelectedRepoPath(),
//   runAnalysis(repoPath, forceRefresh),
//   getCurrentRepoPath(),
//   setFilterStatus(msg, color),
//   toUserFacingErrorMessage(error, tokenProvided),
// }
export function initSettingsView(ctx) {
  const excludeNodeModulesToggle = document.getElementById(
    "toggleExcludeNodeModules",
  );
  const excludeGeneratedFilesToggle = document.getElementById(
    "toggleExcludeGeneratedFiles",
  );
  const countHiddenFilesToggle = document.getElementById(
    "toggleCountHiddenFiles",
  );
  const syncGitignoreToggle = document.getElementById("toggleSyncGitignore");
  const customExclusionsInput = document.getElementById(
    "customExclusionsInput",
  );
  const settingsSavedAt = document.getElementById("settingsSavedAt");
  const profileScopeSelect = document.getElementById("profileScope");
  const profileScopeHint = document.getElementById("profileScopeHint");
  const deleteRepoProfileBtn = document.getElementById("deleteRepoProfile");
  const loadProfileBtn = document.getElementById("loadProfile");
  const saveFiltersBtn = document.getElementById("saveFilters");
  const importGitignoreBtn = document.getElementById("importGitignore");
  const presetSelect = document.getElementById("presetSelect");
  const applyPresetBtn = document.getElementById("applyPreset");

  // ─── Toggle-pattern helpers ────────────────────────────────
  // All patterns ever injected by toggles — used to strip them from textarea
  const ALL_TOGGLE_PATTERNS = new Set([
    ...SETTINGS_NODE_MODULES_PATTERNS,
    ...SETTINGS_VENDOR_PATTERNS,
    ...SETTINGS_BUILD_PATTERNS,
    ...SETTINGS_TEST_PATTERNS,
    ...SETTINGS_MINIFIED_PATTERNS,
    ...SETTINGS_HIDDEN_PATTERNS,
  ]);

  function getToggleGeneratedPatterns(draft) {
    const p = [];
    if (draft.excludeNodeModules)
      p.push(SETTINGS_NODE_MODULES_PATTERNS[0], SETTINGS_VENDOR_PATTERNS[0]);
    if (draft.excludeGeneratedFiles)
      p.push(
        SETTINGS_BUILD_PATTERNS[0],
        SETTINGS_BUILD_PATTERNS[2],
        SETTINGS_BUILD_PATTERNS[4],
        SETTINGS_BUILD_PATTERNS[6],
        SETTINGS_TEST_PATTERNS[0],
        SETTINGS_TEST_PATTERNS[2],
        SETTINGS_TEST_PATTERNS[4],
        SETTINGS_TEST_PATTERNS[6],
        SETTINGS_MINIFIED_PATTERNS[0],
        SETTINGS_MINIFIED_PATTERNS[1],
      );
    if (!draft.countHiddenFiles)
      p.push(SETTINGS_HIDDEN_PATTERNS[0], SETTINGS_HIDDEN_PATTERNS[1]);
    return p;
  }

  // User-typed custom patterns stored separately so toggle rebuilds don't wipe them
  let _userCustomPatterns = "";
  // Patterns loaded from .gitignore when syncGitignoreToggle is ON
  let _gitignorePatterns = "";

  function extractUserCustom(rawValue) {
    const gitignoreSet = new Set(
      (_gitignorePatterns || "")
        .split(/[\n,]/)
        .map((t) => t.trim())
        .filter(Boolean),
    );
    return (rawValue || "")
      .split(/[\n,]/)
      .map((t) => t.trim())
      .filter((t) => t && !ALL_TOGGLE_PATTERNS.has(t) && !gitignoreSet.has(t))
      .join(", ");
  }

  function updateTextareaDisplay(draft) {
    if (!customExclusionsInput) return;
    const toggleParts = getToggleGeneratedPatterns(draft);
    const gitignoreParts = (_gitignorePatterns || "")
      .split(/[\n,]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const customParts = (_userCustomPatterns || "")
      .split(/[\n,]/)
      .map((t) => t.trim())
      .filter(Boolean);
    customExclusionsInput.value = [
      ...toggleParts,
      ...gitignoreParts,
      ...customParts,
    ].join(", ");
  }

  // ─── Render ──────────────────────────────────────────────────
  function renderSettingsPreferencesUi(preferences) {
    const normalizedPrefs = normalizeSettingsFilterPreferences(preferences);
    applyUiTheme(normalizedPrefs.theme);
    if (excludeNodeModulesToggle)
      excludeNodeModulesToggle.checked = normalizedPrefs.excludeNodeModules;
    if (excludeGeneratedFilesToggle)
      excludeGeneratedFilesToggle.checked =
        normalizedPrefs.excludeGeneratedFiles;
    if (countHiddenFilesToggle)
      countHiddenFilesToggle.checked = normalizedPrefs.countHiddenFiles;
    if (customExclusionsInput) {
      _userCustomPatterns = normalizedPrefs.customExclusions || "";
      updateTextareaDisplay(normalizedPrefs);
    }
    if (settingsSavedAt)
      settingsSavedAt.textContent = formatSavedTimeLabel(
        normalizedPrefs.savedAt,
      );
  }

  function getSettingsPreferencesDraft() {
    const gitignoreParts = (_gitignorePatterns || "")
      .split(/[\n,]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const userParts = (_userCustomPatterns || "")
      .split(/[\n,]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const combined = [...new Set([...userParts, ...gitignoreParts])].join(", ");
    return normalizeSettingsFilterPreferences({
      excludeNodeModules: excludeNodeModulesToggle?.checked,
      excludeGeneratedFiles: excludeGeneratedFilesToggle?.checked,
      countHiddenFiles: countHiddenFilesToggle?.checked,
      customExclusions: combined,
      theme:
        document.documentElement.dataset.theme === "light" ? "light" : "dark",
      savedAt: null,
    });
  }

  function syncLegacyFiltersFromSettingsUi() {
    const draft = getSettingsPreferencesDraft();
    const mappedFilters = buildFiltersFromSettingsPreferences(draft);
    ctx.renderFilterSettings(mappedFilters, { updateStatus: false });
    ctx.setExcludeModeStatus(mappedFilters);
    return { draft, mappedFilters };
  }

  async function updateProfileScopeHint() {
    if (!profileScopeHint || !profileScopeSelect || !deleteRepoProfileBtn)
      return;
    const scope = profileScopeSelect.value || "global";
    if (scope !== "repo") {
      profileScopeHint.textContent = "Editing global default profile.";
      deleteRepoProfileBtn.classList.add("hidden");
      return;
    }
    const repoPath = ctx.getSelectedRepoPath();
    if (!repoPath) {
      profileScopeHint.textContent =
        "Enter owner/repo to edit a per-repo profile.";
      deleteRepoProfileBtn.classList.add("hidden");
      return;
    }
    const repoProfile = await getRepoProfileFilters(repoPath);
    if (repoProfile) {
      profileScopeHint.textContent = `Editing repo profile: ${repoPath}`;
      deleteRepoProfileBtn.classList.remove("hidden");
    } else {
      profileScopeHint.textContent = `No repo profile for ${repoPath}. Saving creates one.`;
      deleteRepoProfileBtn.classList.add("hidden");
    }
  }

  async function loadFiltersForSelectedScope() {
    const scope = profileScopeSelect?.value || "global";
    const repoPath = ctx.getSelectedRepoPath();

    if (scope === "repo") {
      if (!repoPath) {
        const globalFilters = await getAnalysisFilters();
        ctx.renderFilterSettings(globalFilters, { updateStatus: false });
        ctx.setFilterStatus(
          "Enter a repository to load a repo profile.",
          "var(--warning)",
        );
        await updateProfileScopeHint();
        return;
      }
      const repoFilters = await getRepoProfileFilters(repoPath);
      if (repoFilters) {
        ctx.renderFilterSettings(repoFilters, { updateStatus: false });
        ctx.setFilterStatus(`Loaded repo profile for ${repoPath}.`);
      } else {
        const globalFilters = await getAnalysisFilters();
        ctx.renderFilterSettings(globalFilters, { updateStatus: false });
        ctx.setFilterStatus(
          `No repo profile for ${repoPath}. Loaded global defaults.`,
          "var(--warning)",
        );
      }
      await updateProfileScopeHint();
      return;
    }

    const globalFilters = await getAnalysisFilters();
    ctx.renderFilterSettings(globalFilters, { updateStatus: false });
    ctx.setFilterStatus("Loaded global default profile.");
    await updateProfileScopeHint();
  }

  async function saveFiltersForSelectedScope() {
    const scope = profileScopeSelect?.value || "global";
    const draft = ctx.getEditorDraftFilters();

    if (scope === "repo") {
      const repoPath = ctx.getSelectedRepoPath();
      if (!repoPath) {
        ctx.setFilterStatus(
          "Enter a repository before saving a repo profile.",
          "var(--warning)",
        );
        return;
      }
      const saved = await saveRepoProfileFilters(repoPath, draft);
      ctx.renderFilterSettings(saved, { updateStatus: false });
      ctx.setFilterStatus(
        `✅ Saved repo profile for ${repoPath}`,
        "var(--success)",
      );
      await updateProfileScopeHint();
      const hasVisibleResults = !document
        .getElementById("resultsSection")
        .classList.contains("hidden");
      if (
        hasVisibleResults &&
        ctx.getCurrentRepoPath() &&
        normalizeRepoKey(ctx.getCurrentRepoPath()) ===
          normalizeRepoKey(repoPath)
      ) {
        ctx.runAnalysis(ctx.getCurrentRepoPath(), true);
      }
      return;
    }

    const saved = await saveAnalysisFilters(draft);
    ctx.renderFilterSettings(saved, { updateStatus: false });
    ctx.setFilterStatus("✅ Saved global default profile", "var(--success)");
    await updateProfileScopeHint();
    const hasVisibleResults = !document
      .getElementById("resultsSection")
      .classList.contains("hidden");
    if (hasVisibleResults && ctx.getCurrentRepoPath()) {
      const currentRepoProfile = await getRepoProfileFilters(
        ctx.getCurrentRepoPath(),
      );
      if (!currentRepoProfile) ctx.runAnalysis(ctx.getCurrentRepoPath(), true);
    }
  }

  function applyPresetToEditor() {
    const key = presetSelect?.value || "";
    const preset = PRESET_RULE_PACKS[key];
    if (!preset) {
      ctx.setFilterStatus("Choose a preset first.", "var(--warning)");
      return;
    }
    ctx.renderFilterSettings(
      normalizeFilters({
        applyExcludes: true,
        excludeExtensions: preset.excludeExtensions,
        excludePaths: preset.excludePaths,
      }),
      { updateStatus: false },
    );
    ctx.setFilterStatus(
      `${preset.label} preset loaded. Click Save Filters to persist.`,
      "var(--warning)",
    );
  }

  async function loadGitignoreIntoToggle(enabled) {
    if (!enabled) {
      _gitignorePatterns = "";
      const draft = getSettingsPreferencesDraft();
      updateTextareaDisplay(draft);
      syncLegacyFiltersFromSettingsUi();
      return;
    }
    const repoPath = ctx.getSelectedRepoPath();
    if (!repoPath) {
      if (syncGitignoreToggle) syncGitignoreToggle.checked = false;
      ctx.setFilterStatus(
        "Enter a repository before syncing .gitignore.",
        "var(--warning)",
      );
      return;
    }
    try {
      const token = (await getToken()).trim();
      const gitignoreText = await fetchRootGitignore(repoPath, token);
      const parsed = parseGitignoreToFilters(gitignoreText);
      const allPatterns = [
        ...parsed.filters.excludeExtensions.map((e) => `.${e}`),
        ...parsed.filters.excludePaths,
      ];
      _gitignorePatterns = allPatterns.join(", ");
      const draft = getSettingsPreferencesDraft();
      updateTextareaDisplay(draft);
      syncLegacyFiltersFromSettingsUi();
      const count = allPatterns.length;
      if (count === 0) {
        ctx.setFilterStatus(
          "No importable patterns found in .gitignore.",
          "var(--warning)",
        );
      } else {
        ctx.setFilterStatus(
          `✅ Loaded ${count} pattern${count === 1 ? "" : "s"} from .gitignore.`,
          "var(--success)",
        );
      }
    } catch (error) {
      if (syncGitignoreToggle) syncGitignoreToggle.checked = false;
      _gitignorePatterns = "";
      if (
        error?.code === "FILE_FETCH_FAILED" &&
        (error.status === 404 || /404/.test(error.message || ""))
      ) {
        ctx.setFilterStatus(
          "No root .gitignore found for this repository.",
          "var(--warning)",
        );
        return;
      }
      const tokenProvided = Boolean((await getToken()).trim());
      ctx.setFilterStatus(
        `Failed to load .gitignore: ${ctx.toUserFacingErrorMessage(error, tokenProvided)}`,
        "var(--error)",
      );
    }
  }

  async function importGitignoreRules() {
    if (!repoPath) {
      ctx.setFilterStatus(
        "Enter a repository before importing .gitignore.",
        "var(--warning)",
      );
      return;
    }
    try {
      const token = (await getToken()).trim();
      const gitignoreText = await fetchRootGitignore(repoPath, token);
      const parsed = parseGitignoreToFilters(gitignoreText);
      const draft = ctx.getEditorDraftFilters();
      const merged = normalizeFilters({
        applyExcludes: true,
        excludeExtensions: [
          ...draft.excludeExtensions,
          ...parsed.filters.excludeExtensions,
        ],
        excludePaths: [...draft.excludePaths, ...parsed.filters.excludePaths],
      });
      ctx.renderFilterSettings(merged, { updateStatus: false });
      const importedCount =
        parsed.filters.excludeExtensions.length +
        parsed.filters.excludePaths.length;
      if (importedCount === 0) {
        ctx.setFilterStatus(
          "Parsed .gitignore, but no importable exclude rules were found.",
          "var(--warning)",
        );
      } else {
        const skippedInfo = parsed.skippedNegations
          ? ` (${parsed.skippedNegations} negation rules skipped)`
          : "";
        ctx.setFilterStatus(
          `Imported ${importedCount} rules from .gitignore${skippedInfo}. Click Save Filters to persist.`,
          "var(--success)",
        );
      }
    } catch (error) {
      if (
        error?.code === "FILE_FETCH_FAILED" &&
        (error.status === 404 || /404/.test(error.message || ""))
      ) {
        ctx.setFilterStatus(
          "No root .gitignore file found for this repository.",
          "var(--warning)",
        );
        return;
      }
      const tokenProvided = Boolean((await getToken()).trim());
      ctx.setFilterStatus(
        `Unable to import .gitignore: ${ctx.toUserFacingErrorMessage(error, tokenProvided)}`,
        "var(--error)",
      );
    }
  }

  // Auto-save when any scope toggle changes so the next scan uses the updated filters.
  async function autoSaveFromSettingsToggle() {
    const { draft } = syncLegacyFiltersFromSettingsUi();
    updateTextareaDisplay(draft);
    await saveSettingsFilterPreferences(draft);
    await saveFiltersForSelectedScope();
  }

  // ─── Event Listeners ─────────────────────────────────────────
  excludeNodeModulesToggle?.addEventListener(
    "change",
    autoSaveFromSettingsToggle,
  );
  excludeGeneratedFilesToggle?.addEventListener(
    "change",
    autoSaveFromSettingsToggle,
  );
  countHiddenFilesToggle?.addEventListener(
    "change",
    autoSaveFromSettingsToggle,
  );

  customExclusionsInput?.addEventListener("input", () => {
    _userCustomPatterns = extractUserCustom(customExclusionsInput.value);
    syncLegacyFiltersFromSettingsUi();
  });

  profileScopeSelect?.addEventListener("change", () => {
    loadFiltersForSelectedScope();
  });

  loadProfileBtn?.addEventListener("click", () => {
    loadFiltersForSelectedScope();
  });

  deleteRepoProfileBtn?.addEventListener("click", async () => {
    const repoPath = ctx.getSelectedRepoPath();
    if (!repoPath) {
      ctx.setFilterStatus(
        "Enter a repository before deleting a repo profile.",
        "var(--warning)",
      );
      return;
    }
    const deleted = await deleteRepoProfileFilters(repoPath);
    if (!deleted) {
      ctx.setFilterStatus(
        `No repo profile found for ${repoPath}.`,
        "var(--warning)",
      );
      await updateProfileScopeHint();
      return;
    }
    await loadFiltersForSelectedScope();
    ctx.setFilterStatus(
      `Deleted repo profile for ${repoPath}.`,
      "var(--success)",
    );
  });

  applyPresetBtn?.addEventListener("click", applyPresetToEditor);
  importGitignoreBtn?.addEventListener("click", importGitignoreRules);
  syncGitignoreToggle?.addEventListener("change", () =>
    loadGitignoreIntoToggle(syncGitignoreToggle.checked),
  );
  document
    .getElementById("importGitignoreInline")
    ?.addEventListener("click", importGitignoreRules);

  saveFiltersBtn?.addEventListener("click", async () => {
    const { draft } = syncLegacyFiltersFromSettingsUi();
    const persistedPreferences = await saveSettingsFilterPreferences(draft);
    renderSettingsPreferencesUi(persistedPreferences);
    await saveFiltersForSelectedScope();
  });

  return {
    renderSettingsPreferencesUi,
    getSettingsPreferencesDraft,
    syncLegacyFiltersFromSettingsUi,
    saveFiltersForSelectedScope,
    loadFiltersForSelectedScope,
    updateProfileScopeHint,
  };
}
