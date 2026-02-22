import {
  formatNumber,
  downloadBlobFile,
  downloadTextFile,
  copyTextToClipboard,
} from "../utils.js";
import {
  buildAnalysisCsv,
  buildExportFilename,
  buildAnalysisPdfBlob,
  formatBadgeLocValue,
  buildReadmeBadgeMarkdown,
} from "../export-utils.js";

// ─── Export View ──────────────────────────────────────────────
// ctx: { getLatestAnalysisData(), getCurrentRepoPath(), setExportStatus(msg, color) }
export function initExportView(ctx) {
  const exportReadySubtitle = document.getElementById("exportReadySubtitle");
  const exportPdfGetBtn = document.getElementById("exportPdfGetBtn");
  const exportCsvGetBtn = document.getElementById("exportCsvGetBtn");
  const exportJsonGetBtn = document.getElementById("exportJsonGetBtn");
  const exportBadgeValue = document.getElementById("exportBadgeValue");
  const exportBadgeMarkdown = document.getElementById("exportBadgeMarkdown");
  const exportCopyMarkdownBtn = document.getElementById(
    "exportCopyMarkdownBtn",
  );

  function renderExportViewData() {
    const data = ctx.getLatestAnalysisData();
    const hasData = Boolean(data && Number.isFinite(Number(data.totalLines)));
    const branch = data?.repoInfo?.default_branch || "main";
    const totalLines = Number(data?.totalLines || 0);

    if (exportReadySubtitle) {
      exportReadySubtitle.textContent = hasData
        ? `${formatNumber(totalLines)} Lines of Code found in "${branch}".`
        : "Run an analysis to prepare exports.";
    }
    if (exportBadgeValue) {
      exportBadgeValue.textContent = hasData
        ? formatBadgeLocValue(totalLines)
        : "0";
    }
    if (exportBadgeMarkdown) {
      exportBadgeMarkdown.value = hasData
        ? buildReadmeBadgeMarkdown(data)
        : "[![LOC](https://img.shields.io/badge/lines_of_code-0-137fec)](https://github.com/user/repo)";
    }
    [
      exportPdfGetBtn,
      exportCsvGetBtn,
      exportJsonGetBtn,
      exportCopyMarkdownBtn,
    ].forEach((btn) => {
      if (btn) btn.disabled = !hasData;
    });
  }

  function exportCurrentAnalysis(format) {
    const data = ctx.getLatestAnalysisData();
    if (!data) {
      ctx.setExportStatus("Run an analysis first.", "var(--warning)");
      return;
    }
    try {
      const repoName =
        data?.repoInfo?.full_name || ctx.getCurrentRepoPath() || "analysis";
      if (format === "pdf") {
        downloadBlobFile(
          buildExportFilename(repoName, "pdf"),
          buildAnalysisPdfBlob(data),
        );
        ctx.setExportStatus("Exported PDF.", "var(--success)");
        return;
      }
      if (format === "json") {
        downloadTextFile(
          buildExportFilename(repoName, "json"),
          JSON.stringify(data, null, 2),
          "application/json;charset=utf-8",
        );
        ctx.setExportStatus("Exported JSON.", "var(--success)");
        return;
      }
      if (format === "csv") {
        downloadTextFile(
          buildExportFilename(repoName, "csv"),
          buildAnalysisCsv(data),
          "text/csv;charset=utf-8",
        );
        ctx.setExportStatus("Exported CSV.", "var(--success)");
        return;
      }
      ctx.setExportStatus("Unknown export format.", "var(--warning)");
    } catch {
      ctx.setExportStatus("Failed to export analysis.", "var(--error)");
    }
  }

  // ─── Event Listeners ─────────────────────────────────────────
  exportPdfGetBtn?.addEventListener("click", () =>
    exportCurrentAnalysis("pdf"),
  );
  exportCsvGetBtn?.addEventListener("click", () =>
    exportCurrentAnalysis("csv"),
  );
  exportJsonGetBtn?.addEventListener("click", () =>
    exportCurrentAnalysis("json"),
  );

  exportCopyMarkdownBtn?.addEventListener("click", async () => {
    const ok = await copyTextToClipboard(exportBadgeMarkdown?.value || "");
    ctx.setExportStatus(
      ok ? "Copied markdown badge." : "Unable to copy markdown.",
      ok ? "var(--success)" : "var(--error)",
    );
  });

  return { renderExportViewData, exportCurrentAnalysis };
}
