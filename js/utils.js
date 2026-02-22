import {
  LANG_COLORS,
  EXT_TO_LANG,
  COMMENT_PATTERNS,
  SETTINGS_NODE_MODULES_PATTERNS,
  SETTINGS_VENDOR_PATTERNS,
  SETTINGS_BUILD_PATTERNS,
  SETTINGS_TEST_PATTERNS,
  SETTINGS_MINIFIED_PATTERNS,
  SETTINGS_HIDDEN_PATTERNS,
} from "./constants.js";

// ─── String Splitting ──────────────────────────────────────────
export function splitByCommaOrNewline(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return String(value).split(/[\n,]/);
}

export function normalizeExtensionValue(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^\*\./, "")
    .replace(/^\./, "")
    .replace(/\*/g, "");
}

export function normalizePathValue(value) {
  return String(value || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .toLowerCase();
}

export function unique(values) {
  return [...new Set(values)];
}

export function normalizeTheme(value) {
  return String(value || "dark").toLowerCase() === "light" ? "light" : "dark";
}

// ─── Filter Normalization ──────────────────────────────────────
export function normalizeFilters(raw = {}) {
  const extensions = unique(
    splitByCommaOrNewline(raw.excludeExtensions)
      .map(normalizeExtensionValue)
      .filter(Boolean),
  );

  const pathInputs = Array.isArray(raw.excludePaths)
    ? raw.excludePaths
    : String(raw.excludePaths || "").split(/\r?\n/);
  const paths = unique(pathInputs.map(normalizePathValue).filter(Boolean));

  return {
    applyExcludes: raw.applyExcludes === true || raw.applyExcludes === "true",
    excludeExtensions: extensions,
    excludePaths: paths,
  };
}

export function normalizeSettingsFilterPreferences(raw = {}) {
  return {
    excludeNodeModules:
      raw.excludeNodeModules === undefined
        ? true
        : Boolean(raw.excludeNodeModules),
    // Merged toggle: build dirs + test files + minified (backwards compat: treat any old field being true as true)
    excludeGeneratedFiles:
      raw.excludeGeneratedFiles === undefined
        ? Boolean(
            raw.excludeBuildDirs ||
            raw.excludeTestFiles ||
            raw.excludeMinifiedFiles,
          )
        : Boolean(raw.excludeGeneratedFiles),
    countHiddenFiles:
      raw.countHiddenFiles === undefined
        ? false
        : Boolean(raw.countHiddenFiles),
    customExclusions: String(raw.customExclusions || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(", "),
    theme: normalizeTheme(raw.theme),
    savedAt:
      raw.savedAt && Number.isFinite(Number(raw.savedAt))
        ? Number(raw.savedAt)
        : null,
  };
}

export function parseCustomExclusionsInput(rawValue) {
  const tokens = String(rawValue || "")
    .split(/[\n,]/)
    .map((token) => token.trim())
    .filter(Boolean);

  const excludeExtensions = [];
  const excludePaths = [];

  for (const token of tokens) {
    const normalized = token.toLowerCase();
    if (/^\*?\.[a-z0-9_-]+$/.test(normalized)) {
      excludeExtensions.push(normalized.replace(/^\*?\./, ""));
      continue;
    }

    if (/^[a-z0-9_-]+$/.test(normalized)) {
      excludeExtensions.push(normalized);
      continue;
    }

    const normalizedPath = normalizePathValue(normalized);
    if (normalizedPath) excludePaths.push(normalizedPath);
  }

  return {
    excludeExtensions: unique(excludeExtensions),
    excludePaths: unique(excludePaths),
  };
}

export function buildFiltersFromSettingsPreferences(preferences) {
  const normalizedPrefs = normalizeSettingsFilterPreferences(preferences);
  const parsedCustom = parseCustomExclusionsInput(
    normalizedPrefs.customExclusions,
  );
  const excludeExtensions = [...parsedCustom.excludeExtensions];
  const excludePaths = [...parsedCustom.excludePaths];

  if (normalizedPrefs.excludeNodeModules) {
    excludePaths.push(
      SETTINGS_NODE_MODULES_PATTERNS[0],
      SETTINGS_VENDOR_PATTERNS[0],
    );
  }

  if (normalizedPrefs.excludeGeneratedFiles) {
    excludePaths.push(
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
  }

  if (!normalizedPrefs.countHiddenFiles) {
    excludePaths.push(...SETTINGS_HIDDEN_PATTERNS);
  }

  const normalizedFilters = normalizeFilters({
    applyExcludes: true,
    excludeExtensions,
    excludePaths,
  });
  normalizedFilters.applyExcludes =
    normalizedFilters.excludeExtensions.length > 0 ||
    normalizedFilters.excludePaths.length > 0;
  return normalizedFilters;
}

export function buildSettingsPreferencesFromFilters(filters) {
  const normalized = normalizeFilters(filters);
  const pathSet = new Set(normalized.excludePaths);

  const hasKnownPath = (patterns) =>
    patterns.some((pattern) => pathSet.has(normalizePathValue(pattern)));
  const excludeNodeModules = hasKnownPath(SETTINGS_NODE_MODULES_PATTERNS);
  const excludeGeneratedFiles =
    hasKnownPath(SETTINGS_BUILD_PATTERNS) ||
    hasKnownPath(SETTINGS_TEST_PATTERNS) ||
    hasKnownPath(SETTINGS_MINIFIED_PATTERNS);
  const excludesHiddenFiles = hasKnownPath(SETTINGS_HIDDEN_PATTERNS);

  const knownPathSet = new Set([
    ...SETTINGS_NODE_MODULES_PATTERNS.map(normalizePathValue),
    ...SETTINGS_VENDOR_PATTERNS.map(normalizePathValue),
    ...SETTINGS_BUILD_PATTERNS.map(normalizePathValue),
    ...SETTINGS_TEST_PATTERNS.map(normalizePathValue),
    ...SETTINGS_MINIFIED_PATTERNS.map(normalizePathValue),
    ...SETTINGS_HIDDEN_PATTERNS.map(normalizePathValue),
  ]);

  const customPaths = normalized.excludePaths.filter(
    (pattern) => !knownPathSet.has(normalizePathValue(pattern)),
  );
  const customExtensions = normalized.excludeExtensions.map((ext) => `.${ext}`);
  const customExclusions = [...customExtensions, ...customPaths].join(", ");

  return normalizeSettingsFilterPreferences({
    excludeNodeModules,
    excludeGeneratedFiles,
    countHiddenFiles: !excludesHiddenFiles,
    customExclusions,
    savedAt: null,
  });
}

// ─── Date / Time Formatting ────────────────────────────────────
export function formatSavedTimeLabel(savedAt) {
  if (!savedAt) return "Last saved: never";
  const diff = Date.now() - Number(savedAt);
  if (diff < 60_000) return "Last saved: just now";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60)
    return `Last saved: ${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return `Last saved: ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `Last saved: ${days} day${days === 1 ? "" : "s"} ago`;
}

export function formatMonthDay(dateValue) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "2-digit",
  });
}

export function formatSessionDateTime(dateValue) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatRelativeTime(dateValue) {
  const ts = new Date(dateValue).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return "just now";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function formatSignedNumber(value) {
  const number = Math.round(Number(value || 0));
  const absFormatted = formatNumber(Math.abs(number));
  if (number > 0) return `+${absFormatted}`;
  if (number < 0) return `-${absFormatted}`;
  return "0";
}

export function formatNumber(n) {
  const numeric = Number(n || 0);
  if (!Number.isFinite(numeric)) return "0";
  return numeric.toLocaleString();
}

export function formatCompactNumber(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) return "0";
  if (Math.abs(number) < 1000) return formatNumber(number);
  return new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  })
    .format(number)
    .toLowerCase();
}

export function toPercent(value, total) {
  const v = Number(value || 0);
  const t = Number(total || 0);
  if (t <= 0) return 0;
  return (v / t) * 100;
}

// ─── Theme ─────────────────────────────────────────────────────
export function applyUiTheme(theme) {
  if (typeof document === "undefined") return;
  const resolved = normalizeTheme(theme);
  document.documentElement.dataset.theme = resolved;
}

// ─── Language Helpers ──────────────────────────────────────────
export function getLang(filename) {
  const ext = filename.split(".").pop().toLowerCase();
  return EXT_TO_LANG[ext] || null;
}

export function getLangColor(lang) {
  return LANG_COLORS[lang] || LANG_COLORS.Other;
}

export function getLanguageShareRows(data, limit = 3) {
  const rows = Object.entries(data?.langMetrics || {})
    .map(([lang, metrics]) => ({
      lang,
      total: Number(metrics?.total || 0),
    }))
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total);

  const total = rows.reduce((sum, item) => sum + item.total, 0);
  const top = rows.slice(0, limit).map((item) => ({
    ...item,
    pct: toPercent(item.total, total),
  }));

  return {
    total,
    rows: top,
    lead: top[0]?.lang || "No language data",
  };
}

// ─── Repo Input Parsing ────────────────────────────────────────
export function parseRepoInput(raw) {
  raw = raw.trim();
  const urlMatch = raw.match(/github\.com\/([^/]+\/[^/?\s#]+)/);
  if (urlMatch) return urlMatch[1].replace(/\.git$/, "");
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return raw;
  return null;
}

export function normalizeRepoKey(repoPath) {
  return String(repoPath || "")
    .trim()
    .toLowerCase();
}

// ─── Line Analyzer ─────────────────────────────────────────────
export function analyzeLines(content, lang) {
  const lines = content.split("\n");
  let code = 0,
    comments = 0,
    blank = 0;
  const pattern = COMMENT_PATTERNS[lang] || {};
  let inMulti = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") {
      blank++;
      continue;
    }

    if (inMulti) {
      comments++;
      if (pattern.multi_end && pattern.multi_end.test(trimmed)) inMulti = false;
      continue;
    }

    if (pattern.multi_start && pattern.multi_start.test(trimmed)) {
      comments++;
      if (!(pattern.multi_end && pattern.multi_end.test(trimmed)))
        inMulti = true;
      continue;
    }

    if (pattern.single && pattern.single.test(trimmed)) {
      comments++;
      continue;
    }

    code++;
  }

  return { total: lines.length, code, comments, blank };
}

// ─── File / Path Helpers ───────────────────────────────────────
export function getFileExtension(path) {
  const fileName = (path || "").split("/").pop() || "";
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0) return "";
  return fileName.slice(dotIndex + 1).toLowerCase();
}

export function normalizePathForTree(path) {
  return String(path || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

// ─── Glob Matching ─────────────────────────────────────────────
function escapeRegExpChar(ch) {
  return /[|\\{}()[\]^$+?.]/.test(ch) ? `\\${ch}` : ch;
}

function globToRegExp(glob) {
  const pattern = normalizePathValue(glob);
  let regex = "^";

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    const next = pattern[i + 1];

    if (ch === "*" && next === "*") {
      const afterDoubleStar = pattern[i + 2];
      if (afterDoubleStar === "/") {
        regex += "(?:.*\\/)?";
        i += 2;
      } else {
        regex += ".*";
        i += 1;
      }
      continue;
    }

    if (ch === "*") {
      regex += "[^/]*";
      continue;
    }

    if (ch === "?") {
      regex += "[^/]";
      continue;
    }

    regex += escapeRegExpChar(ch);
  }

  regex += "$";
  return new RegExp(regex);
}

function compilePathPatterns(patterns) {
  const normalized = Array.isArray(patterns) ? patterns : [];
  return normalized
    .map((pattern) => {
      try {
        return globToRegExp(pattern);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function compileExcludeRules(filters) {
  const normalized = normalizeFilters(filters);
  return {
    extensionSet: new Set(normalized.excludeExtensions),
    pathPatterns: compilePathPatterns(normalized.excludePaths),
  };
}

export function matchesExclude(filePath, compiledRules) {
  const normalizedPath = String(filePath || "")
    .replace(/\\/g, "/")
    .toLowerCase();
  const ext = getFileExtension(normalizedPath);
  if (ext && compiledRules.extensionSet.has(ext)) return true;
  return compiledRules.pathPatterns.some((pattern) =>
    pattern.test(normalizedPath),
  );
}

// ─── Hash / Signature ──────────────────────────────────────────
function hashString(value) {
  let hash = 5381;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 33) ^ value.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}

export function getFilterSignature(filters) {
  const normalized = normalizeFilters(filters);
  return hashString(
    JSON.stringify({
      applyExcludes: normalized.applyExcludes,
      excludeExtensions: normalized.excludeExtensions,
      excludePaths: normalized.excludePaths,
    }),
  );
}

// ─── Gitignore Parser ──────────────────────────────────────────
export function parseGitignoreToFilters(gitignoreText) {
  const lines = String(gitignoreText || "").split(/\r?\n/);
  const excludeExtensions = [];
  const excludePaths = [];
  let skippedNegations = 0;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("!")) {
      skippedNegations++;
      continue;
    }

    const rootAnchored = trimmed.startsWith("/");
    const directoryHint = trimmed.endsWith("/");
    const withoutTrailingSlash = trimmed.replace(/\/+$/, "");
    const normalized = normalizePathValue(withoutTrailingSlash);
    if (!normalized) continue;

    const extMatch = normalized.match(/^\*\.([a-z0-9._-]+)$/i);
    if (extMatch) {
      excludeExtensions.push(normalizeExtensionValue(extMatch[1]));
      continue;
    }

    if (directoryHint) {
      if (rootAnchored) {
        excludePaths.push(`${normalized}/**`);
      } else if (normalized.includes("/")) {
        excludePaths.push(`${normalized}/**`);
        excludePaths.push(`**/${normalized}/**`);
      } else {
        excludePaths.push(`**/${normalized}/**`);
      }
      continue;
    }

    if (!rootAnchored && !normalized.includes("/")) {
      excludePaths.push(`**/${normalized}`);
      excludePaths.push(`**/${normalized}/**`);
      continue;
    }

    excludePaths.push(normalized);
  }

  return {
    filters: normalizeFilters({
      applyExcludes: true,
      excludeExtensions,
      excludePaths,
    }),
    skippedNegations,
  };
}

// ─── CSV Helpers ───────────────────────────────────────────────
export function csvEscape(value) {
  const str = String(value ?? "");
  if (!/[",\n]/.test(str)) return str;
  return `"${str.replace(/"/g, '""')}"`;
}

export function toCsvRow(values) {
  return values.map(csvEscape).join(",");
}

// ─── History Entry Builder ─────────────────────────────────────
export function toHistoryEntry(data) {
  const repoPath = normalizeRepoKey(data?.repoInfo?.full_name || "");
  if (!repoPath) return null;

  const analyzedAt = new Date(data?.analyzedAt || Date.now()).toISOString();
  const totalLines = Number(data?.totalLines || 0);
  const totalCode = Number(data?.totalCode || 0);
  const totalComments = Number(data?.totalComments || 0);
  const totalBlank = Number(data?.totalBlank || 0);
  const filesAnalyzed = Number(data?.filesAnalyzed || 0);

  return {
    id: `${repoPath}__${analyzedAt}`,
    repoPath,
    repoName: data?.repoInfo?.full_name || repoPath,
    branch: data?.repoInfo?.default_branch || "main",
    analyzedAt,
    totalLines,
    totalCode,
    totalComments,
    totalBlank,
    filesAnalyzed,
  };
}

// ─── History CSV Builder ───────────────────────────────────────
export function toHistoryCsv(entries) {
  const rows = [
    toCsvRow([
      "Repository",
      "Branch",
      "Scanned At",
      "Total Lines",
      "Code",
      "Comments",
      "Blank",
      "Files",
    ]),
  ];
  for (const entry of entries) {
    rows.push(
      toCsvRow([
        entry.repoName || entry.repoPath || "",
        entry.branch || "",
        entry.analyzedAt || "",
        entry.totalLines || 0,
        entry.totalCode || 0,
        entry.totalComments || 0,
        entry.totalBlank || 0,
        entry.filesAnalyzed || 0,
      ]),
    );
  }
  return rows.join("\n");
}

// ─── Explorer Tree Builders ────────────────────────────────────
function createExplorerFolder(name, path) {
  return {
    type: "folder",
    name,
    path,
    total: 0,
    filesCount: 0,
    folders: new Map(),
    files: [],
  };
}

export function buildExplorerTree(fileResults) {
  const root = createExplorerFolder("/", "");
  const allFiles = [];
  let totalLines = 0;

  for (const file of Array.isArray(fileResults) ? fileResults : []) {
    const normalizedPath = normalizePathForTree(file.path);
    if (!normalizedPath) continue;
    const total = Number(file.total || 0);
    totalLines += total;

    const segments = normalizedPath.split("/");
    const fileName = segments[segments.length - 1] || normalizedPath;
    let current = root;
    current.total += total;
    current.filesCount += 1;
    let currentPath = "";

    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i];
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      if (!current.folders.has(segment)) {
        current.folders.set(
          segment,
          createExplorerFolder(segment, currentPath),
        );
      }
      current = current.folders.get(segment);
      current.total += total;
      current.filesCount += 1;
    }

    const fileEntry = {
      type: "file",
      name: fileName,
      path: normalizedPath,
      total,
      code: Number(file.code || 0),
      comments: Number(file.comments || 0),
      blank: Number(file.blank || 0),
      lang: file.lang || "Other",
    };
    current.files.push(fileEntry);
    allFiles.push(fileEntry);
  }

  return {
    root,
    allFiles: allFiles.sort((a, b) => b.total - a.total),
    totalFiles: allFiles.length,
    totalLines,
  };
}

export function getFolderNodeByPath(treeRoot, targetPath) {
  const normalizedPath = normalizePathForTree(targetPath);
  if (!normalizedPath) return treeRoot;
  const segments = normalizedPath.split("/");
  let current = treeRoot;
  for (const segment of segments) {
    if (!current.folders.has(segment)) return null;
    current = current.folders.get(segment);
  }
  return current;
}

export function getExplorerFolderEntries(node) {
  if (!node) return [];
  const folders = [...node.folders.values()]
    .map((folder) => ({
      type: "folder",
      name: folder.name,
      path: folder.path,
      total: folder.total,
      filesCount: folder.filesCount,
      children: folder,
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const files = [...node.files]
    .map((file) => ({
      type: "file",
      name: file.name,
      path: file.path,
      total: file.total,
      file: file,
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return [...folders, ...files];
}

export function filterExplorerFiles(allFiles, searchTerm) {
  const normalizedSearch = String(searchTerm || "")
    .trim()
    .toLowerCase();
  if (!normalizedSearch) return [...allFiles];
  return allFiles.filter(
    (file) =>
      file.name.toLowerCase().includes(normalizedSearch) ||
      file.path.toLowerCase().includes(normalizedSearch) ||
      String(file.lang || "")
        .toLowerCase()
        .includes(normalizedSearch),
  );
}

// ─── Clipboard ─────────────────────────────────────────────────
export async function copyTextToClipboard(text) {
  const value = String(text || "");
  if (!value) return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to legacy copy method.
  }

  const temp = document.createElement("textarea");
  temp.value = value;
  temp.setAttribute("readonly", "");
  temp.style.position = "fixed";
  temp.style.opacity = "0";
  document.body.appendChild(temp);
  temp.select();
  temp.setSelectionRange(0, temp.value.length);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  temp.remove();
  return copied;
}

// ─── File download helpers ─────────────────────────────────────
export function downloadBlobFile(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  downloadBlobFile(filename, blob);
}
