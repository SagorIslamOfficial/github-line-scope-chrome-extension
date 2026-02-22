// ─── Language + Comment Pattern Maps ──────────────────────────
export const EXT_TO_LANG = {
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  ts: "TypeScript",
  tsx: "TypeScript",
  py: "Python",
  pyw: "Python",
  java: "Java",
  cpp: "C++",
  cc: "C++",
  cxx: "C++",
  hpp: "C++",
  c: "C",
  h: "C",
  cs: "C#",
  go: "Go",
  rs: "Rust",
  rb: "Ruby",
  php: "PHP",
  swift: "Swift",
  kt: "Kotlin",
  kts: "Kotlin",
  dart: "Dart",
  html: "HTML",
  htm: "HTML",
  css: "CSS",
  scss: "SCSS",
  sass: "SCSS",
  vue: "Vue",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  md: "Markdown",
  mdx: "Markdown",
  json: "JSON",
  yml: "YAML",
  yaml: "YAML",
};

export const COMMENT_PATTERNS = {
  JavaScript: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  TypeScript: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  "C++": { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  C: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  "C#": { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  Java: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  Go: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  Rust: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  Swift: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  Kotlin: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  PHP: { single: /^\s*(\/\/|#)/, multi_start: /\/\*/, multi_end: /\*\// },
  Python: { single: /^\s*#/, multi_start: /"""/, multi_end: /"""/ },
  Ruby: { single: /^\s*#/, multi_start: /^=begin/, multi_end: /^=end/ },
  Shell: { single: /^\s*#/ },
  HTML: { multi_start: /<!--/, multi_end: /-->/ },
  CSS: { multi_start: /\/\*/, multi_end: /\*\// },
  SCSS: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  Vue: { single: /^\s*\/\//, multi_start: /\/\*/, multi_end: /\*\// },
  YAML: { single: /^\s*#/ },
  Markdown: {},
  JSON: {},
};

// ─── Cache / State Constants ───────────────────────────────────
export const CACHE_TTL_MS = 30 * 60 * 1000;
export const RUNNING_STALE_MS = 10 * 60 * 1000;
export const ANALYSIS_STATE_PREFIX = "analysisState_";

// ─── General Utilities ─────────────────────────────────────────
export function parseJSONSafe(text) {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

export function shortenMessage(text, maxLen = 220) {
  const value = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (value.length <= maxLen) return value;
  return `${value.slice(0, maxLen - 1)}...`;
}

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

export function hashString(value) {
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

export function getCacheKey(repoPath, filters) {
  const repoKey = repoPath.replace(/\//g, "__");
  return `cache_${repoKey}__${getFilterSignature(filters)}`;
}

export function getAnalysisStateKey(repoPath) {
  return `${ANALYSIS_STATE_PREFIX}${repoPath.replace(/\//g, "__")}`;
}

export function getLang(filename) {
  const ext = filename.split(".").pop().toLowerCase();
  return EXT_TO_LANG[ext] || null;
}

export function getFileExtension(path) {
  const fileName = (path || "").split("/").pop() || "";
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0) return "";
  return fileName.slice(dotIndex + 1).toLowerCase();
}

export function normalizeTimestampMap(raw) {
  const map = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const normalized = {};
  for (const [key, value] of Object.entries(map)) {
    const ts = Number(value);
    if (Number.isFinite(ts) && ts > 0) normalized[key] = ts;
  }
  return normalized;
}

// ─── Glob / Path Matching ──────────────────────────────────────
function escapeRegExpChar(ch) {
  return /[|\\{}()[\]^$+?.]/.test(ch) ? `\\${ch}` : ch;
}

export function globToRegExp(glob) {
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

export function compilePathPatterns(patterns) {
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

// ─── Code Line Analysis ────────────────────────────────────────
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

// ─── GitHub Path / Base64 Helpers ──────────────────────────────
export function encodeGitHubPath(path) {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function decodeBase64Content(base64Value) {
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
