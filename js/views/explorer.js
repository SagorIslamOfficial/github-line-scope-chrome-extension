import { EXPLORER_CHILD_FILE_LIMIT } from "../constants.js";
import {
  formatNumber,
  formatCompactNumber,
  normalizePathForTree,
  buildExplorerTree,
  getFolderNodeByPath,
  getExplorerFolderEntries,
  filterExplorerFiles,
} from "../utils.js";

// ─── Explorer View ────────────────────────────────────────────
// ctx: { (none required — fully self-contained) }
export function initExplorerView() {
  const explorerList = document.getElementById("explorerList");
  const explorerEmpty = document.getElementById("explorerEmpty");
  const explorerBreadcrumb = document.getElementById("explorerBreadcrumb");
  const explorerTotalFiles = document.getElementById("explorerTotalFiles");
  const explorerTotalLines = document.getElementById("explorerTotalLines");
  const explorerFilterBtn = document.getElementById("explorerFilterBtn");
  const explorerSearchInput = document.getElementById("explorerSearchInput");

  let explorerTreeState = buildExplorerTree([]);
  let explorerCurrentPath = "";
  let explorerSearchTerm = "";
  let explorerSortMode = "loc";
  let explorerExpandedFolders = new Set();

  // ─── Helpers ─────────────────────────────────────────────────
  function sortExplorerEntries(entries) {
    const folders = entries.filter((item) => item.type === "folder");
    const files = entries.filter((item) => item.type === "file");
    const sorter =
      explorerSortMode === "name"
        ? (a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        : (a, b) =>
            b.total - a.total ||
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    folders.sort(sorter);
    files.sort(sorter);
    return [...folders, ...files];
  }

  function syncExplorerSortButton() {
    if (!explorerFilterBtn) return;
    const usingNameSort = explorerSortMode === "name";
    const label = usingNameSort
      ? "Sort by name (tap for largest first)"
      : "Sort by largest lines (tap for name)";
    explorerFilterBtn.title = label;
    explorerFilterBtn.setAttribute("aria-label", label);
    explorerFilterBtn.classList.toggle("active", usingNameSort);
  }

  function renderExplorerBreadcrumb() {
    if (!explorerBreadcrumb) return;
    explorerBreadcrumb.innerHTML = "";
    if (explorerSearchTerm) {
      const searchLabel = document.createElement("span");
      searchLabel.textContent = `Search: ${explorerSearchTerm}`;
      searchLabel.className = "explorer-crumb active";
      explorerBreadcrumb.appendChild(searchLabel);
      return;
    }

    const segments = normalizePathForTree(explorerCurrentPath)
      .split("/")
      .filter(Boolean);
    const crumbs = [{ label: "/", path: "" }];
    let running = "";
    for (const segment of segments) {
      running = running ? `${running}/${segment}` : segment;
      crumbs.push({ label: segment, path: running });
    }

    crumbs.forEach((crumb, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `explorer-crumb ${index === crumbs.length - 1 ? "active" : ""}`;
      button.dataset.path = crumb.path;
      button.textContent = crumb.label;
      explorerBreadcrumb.appendChild(button);
      if (index < crumbs.length - 1) {
        const sep = document.createElement("span");
        sep.textContent = "/";
        explorerBreadcrumb.appendChild(sep);
      }
    });
  }

  function renderExplorerRows(
    entries,
    parentElement,
    maxTotal,
    nested = false,
  ) {
    const safeMax = Math.max(1, Number(maxTotal || 1));
    for (const entry of entries) {
      const row = document.createElement("article");
      row.className = nested ? "explorer-child-row" : "explorer-row";
      const isExpanded =
        entry.type === "folder" && explorerExpandedFolders.has(entry.path);
      if (entry.type === "folder" && isExpanded)
        row.classList.add("folder", "expanded");
      else if (entry.type === "folder") row.classList.add("folder");

      const head = document.createElement("div");
      head.className = "explorer-row-head";

      const leftBtn = document.createElement("button");
      leftBtn.className = "explorer-row-left explorer-row-link";
      leftBtn.type = "button";
      leftBtn.dataset.action = entry.type === "folder" ? "open-folder" : "noop";
      leftBtn.dataset.path = entry.path;

      const icon = document.createElement("span");
      icon.className = "explorer-row-icon";
      icon.innerHTML =
        entry.type === "folder"
          ? `<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-folder"></use></svg>`
          : `<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-file-code"></use></svg>`;
      const name = document.createElement("span");
      name.className = "explorer-row-name";
      name.textContent = entry.name;
      name.title = entry.path;
      leftBtn.append(icon, name);

      const right = document.createElement("div");
      right.className = "explorer-row-right";
      const loc = document.createElement("span");
      loc.className = "explorer-row-loc";
      loc.textContent =
        entry.type === "folder"
          ? `${formatCompactNumber(entry.total)} LOC`
          : formatCompactNumber(entry.total);
      right.appendChild(loc);

      if (entry.type === "folder") {
        const toggleBtn = document.createElement("button");
        toggleBtn.className = "explorer-row-toggle";
        toggleBtn.type = "button";
        toggleBtn.dataset.action = "toggle-folder";
        toggleBtn.dataset.path = entry.path;
        toggleBtn.innerHTML = isExpanded
          ? `<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chevron-down"></use></svg>`
          : `<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chevron-right"></use></svg>`;
        right.appendChild(toggleBtn);
      }

      head.append(leftBtn, right);
      row.appendChild(head);

      const fillWidth = Math.max(2, Math.round((entry.total / safeMax) * 100));
      const bar = document.createElement("div");
      bar.className = "explorer-row-bar";
      const fill = document.createElement("div");
      fill.className = "explorer-row-fill";
      fill.style.width = `${fillWidth}%`;
      bar.appendChild(fill);
      row.appendChild(bar);
      parentElement.appendChild(row);

      if (entry.type === "folder" && isExpanded) {
        const childContainer = document.createElement("div");
        childContainer.className = "explorer-children";
        const childEntries = sortExplorerEntries(
          getExplorerFolderEntries(entry.children).slice(
            0,
            EXPLORER_CHILD_FILE_LIMIT,
          ),
        );
        if (childEntries.length > 0) {
          renderExplorerRows(childEntries, childContainer, entry.total, true);
        }
        row.appendChild(childContainer);
      }
    }
  }

  function renderExplorerViewData() {
    if (!explorerList || !explorerEmpty) return;
    syncExplorerSortButton();
    renderExplorerBreadcrumb();
    explorerList.innerHTML = "";

    const searchTerm = explorerSearchTerm.trim();
    if (searchTerm) {
      const matched = filterExplorerFiles(
        explorerTreeState.allFiles,
        searchTerm,
      )
        .map((file) => ({
          type: "file",
          name: file.name,
          path: file.path,
          total: file.total,
          file,
        }))
        .slice(0, 400);
      const maxTotal = matched.reduce(
        (max, item) => Math.max(max, Number(item.total || 0)),
        1,
      );
      renderExplorerRows(sortExplorerEntries(matched), explorerList, maxTotal);
      const filteredLines = matched.reduce(
        (sum, item) => sum + Number(item.total || 0),
        0,
      );
      if (explorerTotalFiles)
        explorerTotalFiles.textContent = formatNumber(matched.length);
      if (explorerTotalLines)
        explorerTotalLines.textContent = formatCompactNumber(filteredLines);
      if (explorerEmpty) {
        explorerEmpty.textContent = `No files matched "${searchTerm}".`;
        explorerEmpty.classList.toggle("hidden", matched.length > 0);
      }
      return;
    }

    const currentNode =
      getFolderNodeByPath(explorerTreeState.root, explorerCurrentPath) ||
      explorerTreeState.root;
    const entries = sortExplorerEntries(getExplorerFolderEntries(currentNode));
    const maxTotal = entries.reduce(
      (max, item) => Math.max(max, Number(item.total || 0)),
      1,
    );
    renderExplorerRows(entries, explorerList, maxTotal);

    if (explorerTotalFiles)
      explorerTotalFiles.textContent = formatNumber(
        explorerTreeState.totalFiles,
      );
    if (explorerTotalLines)
      explorerTotalLines.textContent = formatCompactNumber(
        explorerTreeState.totalLines,
      );
    if (explorerEmpty) {
      explorerEmpty.textContent = "No files to display.";
      explorerEmpty.classList.toggle("hidden", entries.length > 0);
    }
  }

  function openExplorerFolder(path) {
    explorerCurrentPath = normalizePathForTree(path);
    explorerSearchTerm = "";
    if (explorerSearchInput) explorerSearchInput.value = "";
    renderExplorerViewData();
  }

  function toggleExplorerFolder(path) {
    const normalizedPath = normalizePathForTree(path);
    if (!normalizedPath) return;
    if (explorerExpandedFolders.has(normalizedPath)) {
      explorerExpandedFolders.delete(normalizedPath);
    } else {
      explorerExpandedFolders.add(normalizedPath);
    }
    renderExplorerViewData();
  }

  function resetExplorerToRoot() {
    explorerCurrentPath = "";
    explorerExpandedFolders = new Set();
    explorerSearchTerm = "";
    if (explorerSearchInput) explorerSearchInput.value = "";
  }

  function rebuildExplorerTreeFromData(data, options = {}) {
    const { render = true } = options;
    explorerTreeState = buildExplorerTree(data?.fileResults || []);
    resetExplorerToRoot();
    if (render) renderExplorerViewData();
  }

  // ─── Event Listeners ─────────────────────────────────────────
  explorerFilterBtn?.addEventListener("click", () => {
    explorerSortMode = explorerSortMode === "loc" ? "name" : "loc";
    syncExplorerSortButton();
    renderExplorerViewData();
  });

  explorerSearchInput?.addEventListener("input", () => {
    explorerSearchTerm = explorerSearchInput.value.trim();
    renderExplorerViewData();
  });

  explorerBreadcrumb?.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const crumb = target.closest(".explorer-crumb");
    if (!(crumb instanceof HTMLButtonElement)) return;
    openExplorerFolder(crumb.dataset.path || "");
  });

  explorerList?.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const actionButton = target.closest("[data-action]");
    if (!(actionButton instanceof HTMLButtonElement)) return;
    const action = actionButton.dataset.action || "";
    const path = actionButton.dataset.path || "";
    if (action === "open-folder") {
      openExplorerFolder(path);
      return;
    }
    if (action === "toggle-folder") toggleExplorerFolder(path);
  });

  // Initial button state
  syncExplorerSortButton();

  const getTreeTotalFiles = () => explorerTreeState.totalFiles;

  return {
    renderExplorerViewData,
    rebuildExplorerTreeFromData,
    getTreeTotalFiles,
  };
}
