import { toCsvRow, formatNumber } from "./utils.js";

// ─── Analysis CSV Builder ──────────────────────────────────────
export function buildAnalysisCsv(data) {
  const {
    repoInfo = {},
    analyzedAt = "",
    totalLines = 0,
    totalCode = 0,
    totalComments = 0,
    totalBlank = 0,
    filesInTree = 0,
    filesAnalyzed = 0,
    filesExcluded = 0,
    applyExcludesUsed = false,
    activeExcludeExtensions = [],
    activeExcludePaths = [],
    langMetrics = {},
    fileResults = [],
  } = data || {};

  const rows = [];
  rows.push(toCsvRow(["Section", "Key", "Value"]));
  rows.push(toCsvRow(["Summary", "Repository", repoInfo.full_name || ""]));
  rows.push(toCsvRow(["Summary", "Analyzed At", analyzedAt]));
  rows.push(toCsvRow(["Summary", "Apply Excludes", applyExcludesUsed]));
  rows.push(toCsvRow(["Summary", "Files In Tree", filesInTree]));
  rows.push(toCsvRow(["Summary", "Files Analyzed", filesAnalyzed]));
  rows.push(toCsvRow(["Summary", "Files Excluded", filesExcluded]));
  rows.push(toCsvRow(["Summary", "Total Lines", totalLines]));
  rows.push(toCsvRow(["Summary", "Code Lines", totalCode]));
  rows.push(toCsvRow(["Summary", "Comment Lines", totalComments]));
  rows.push(toCsvRow(["Summary", "Blank Lines", totalBlank]));
  rows.push(
    toCsvRow([
      "Summary",
      "Active Exclude Extensions",
      activeExcludeExtensions.join("; "),
    ]),
  );
  rows.push(
    toCsvRow([
      "Summary",
      "Active Exclude Paths",
      activeExcludePaths.join("; "),
    ]),
  );
  rows.push("");

  rows.push(
    toCsvRow([
      "Language",
      "Name",
      "Total Lines",
      "Code Lines",
      "Comment Lines",
      "Blank Lines",
      "Files",
    ]),
  );
  const sortedLangs = Object.entries(langMetrics).sort(
    (a, b) => (b[1]?.total || 0) - (a[1]?.total || 0),
  );
  for (const [lang, metrics] of sortedLangs) {
    rows.push(
      toCsvRow([
        "Language",
        lang,
        metrics.total || 0,
        metrics.code || 0,
        metrics.comments || 0,
        metrics.blank || 0,
        metrics.files || 0,
      ]),
    );
  }
  rows.push("");

  rows.push(
    toCsvRow([
      "File",
      "Path",
      "Language",
      "Total Lines",
      "Code Lines",
      "Comment Lines",
      "Blank Lines",
    ]),
  );
  for (const file of fileResults) {
    rows.push(
      toCsvRow([
        "File",
        file.path,
        file.lang,
        file.total || 0,
        file.code || 0,
        file.comments || 0,
        file.blank || 0,
      ]),
    );
  }

  return rows.join("\n");
}

// ─── Export Filename Builder ───────────────────────────────────
export function buildExportFilename(repoFullName, extension) {
  const safeRepo = String(repoFullName || "analysis")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${safeRepo || "analysis"}-${timestamp}.${extension}`;
}

// ─── PDF Builder ───────────────────────────────────────────────
function sanitizePdfText(value) {
  return String(value || "").replace(/[^\x20-\x7e]/g, " ");
}

function escapePdfText(value) {
  return sanitizePdfText(value)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildSimplePdfDocument(lines) {
  const contentRows = ["BT", "/F1 12 Tf", "72 760 Td"];
  const maxLines = 42;
  const safeLines = Array.isArray(lines) ? lines.slice(0, maxLines) : [];

  safeLines.forEach((line, index) => {
    if (index > 0) contentRows.push("0 -16 Td");
    contentRows.push(`(${escapePdfText(line)}) Tj`);
  });
  contentRows.push("ET");

  const stream = contentRows.join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n",
    `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(pdf.length);
    pdf += object;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return pdf;
}

export function buildAnalysisPdfBlob(data) {
  const safeData = data || {};
  const repoName = safeData?.repoInfo?.full_name || "unknown/repo";
  const branch = safeData?.repoInfo?.default_branch || "main";
  const analyzedAt = safeData?.analyzedAt
    ? new Date(safeData.analyzedAt).toLocaleString()
    : new Date().toLocaleString();
  const totalLines = Number(safeData.totalLines || 0);
  const totalCode = Number(safeData.totalCode || 0);
  const totalComments = Number(safeData.totalComments || 0);
  const totalBlank = Number(safeData.totalBlank || 0);
  const filesAnalyzed = Number(safeData.filesAnalyzed || 0);
  const filesInTree = Number(safeData.filesInTree || filesAnalyzed);
  const filesExcluded = Number(
    safeData.filesExcluded || Math.max(0, filesInTree - filesAnalyzed),
  );
  const languageRows = Object.entries(safeData.langMetrics || {})
    .sort((a, b) => Number(b[1]?.total || 0) - Number(a[1]?.total || 0))
    .slice(0, 12);

  const lines = [
    "GithubLineScope - Repository Analysis Report",
    "",
    `Repository: ${repoName}`,
    `Branch: ${branch}`,
    `Analyzed At: ${analyzedAt}`,
    "",
    `Total Lines: ${formatNumber(totalLines)}`,
    `Code Lines: ${formatNumber(totalCode)}`,
    `Comment Lines: ${formatNumber(totalComments)}`,
    `Blank Lines: ${formatNumber(totalBlank)}`,
    `Files Analyzed: ${formatNumber(filesAnalyzed)} / ${formatNumber(filesInTree)}`,
    `Files Excluded: ${formatNumber(filesExcluded)}`,
    "",
    "Language Breakdown:",
  ];

  if (!languageRows.length) {
    lines.push("  No language metrics available.");
  } else {
    for (const [lang, metrics] of languageRows) {
      const langLines = Number(metrics?.total || 0);
      const pct =
        totalLines > 0 ? Math.round((langLines / totalLines) * 100) : 0;
      lines.push(`  ${lang}: ${formatNumber(langLines)} lines (${pct}%)`);
    }
  }

  const pdf = buildSimplePdfDocument(lines);
  return new Blob([pdf], { type: "application/pdf" });
}

// ─── Badge Builder ─────────────────────────────────────────────
export function formatBadgeLocValue(totalLines) {
  const n = Math.max(0, Number(totalLines || 0));
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) {
    const value = n >= 10000 ? (n / 1000).toFixed(0) : (n / 1000).toFixed(1);
    return `${value.replace(/\.0$/, "")}k`;
  }
  const value =
    n >= 10_000_000 ? (n / 1_000_000).toFixed(0) : (n / 1_000_000).toFixed(1);
  return `${value.replace(/\.0$/, "")}m`;
}

export function buildReadmeBadgeMarkdown(data) {
  const repoName = data?.repoInfo?.full_name || "user/repo";
  const repoUrl = data?.repoInfo?.html_url || `https://github.com/${repoName}`;
  const badgeValue = formatBadgeLocValue(data?.totalLines || 0);
  const badgeUrl = `https://img.shields.io/badge/lines_of_code-${encodeURIComponent(badgeValue)}-137fec`;
  return `[![LOC](${badgeUrl})](${repoUrl})`;
}
