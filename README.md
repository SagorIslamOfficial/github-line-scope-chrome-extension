# GithubLineScope – Chrome Extension

Analyze code metrics for any GitHub repository — lines, languages, comments, blanks, and directly in your browser.

---

## Installation

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** and select the `github-line-scope-chrome-extension` folder

---

## Setup

### GitHub Token (Recommended)

Without a token, GitHub limits requests to 60/hour and blocks private repos.

1. Go to https://github.com/settings/tokens
2. Create a token with `repo` scope (classic) or repository access (fine-grained)
3. Open the extension → click **⚙ Settings** → paste your token → **Save**

### Google Drive Sync (Optional)

1. Create a Web OAuth client in [Google Cloud Console](https://console.cloud.google.com/)
2. Add this redirect URI: `https://<your-extension-id>.chromiumapp.org/google-drive-sync`
3. Grant scope: `https://www.googleapis.com/auth/drive.appdata`
4. Open **⚙ Settings → Google Drive Sync** → paste your **Client ID** → **Save ID**
5. Click **Link Drive**

If not linked, the extension works fully in local-only mode.

---

## Usage

### Analyze a Repository

1. Click the extension icon in the Chrome toolbar
2. Type `owner/repo` or paste a full GitHub URL, then press **Analyze**
3. **Or** — while browsing any GitHub repo page, click **Analyze Current Page** and it auto-fills and runs

Results show total lines, language breakdown, per-language stats, and top files.

---

## Tabs

### Analysis (chart icon)

The main view. Appears automatically after any analysis runs.

- Total lines of code for the repository
- Language breakdown with visual progress bars (byte share from GitHub API)
- Per-language stats: code lines, comment lines, blank lines, file count
- Top files ranked by line count

### History (clock icon)

Tracks how a repository's line count changes over time across multiple analysis runs.

- Trend bar chart with selectable time ranges: **1M**, **3M**, **1Y**, **All**
- Summary stats: total growth, last scan date, average change per session
- Full session list with per-run line count and signed delta vs previous
- Export the history log as CSV

### Explorer (folder icon)

Browse the repository's file tree from the last analysis — without leaving the popup.

- Navigate into folders by clicking them; breadcrumb trail shows your path
- Each folder and file shows its total line count
- Sort by **largest lines first** or **name A→Z**
- Search bar to filter files and folders by name

### Compare (branches icon)

Two comparison modes in one tab:

**Repo vs Repo**

- Enter a second `owner/repo` and run a side-by-side comparison against the current repo
- See line count delta, per-metric differences, and language stack comparison for both repos
- Insight summary highlights which repo leads and by how much

**Branch vs Branch**

- Pick any two branches of the current repo from dropdown selectors
- Run a diff to see additions, deletions, net change, and affected languages

### Export (share icon)

Download or copy the results from the last analysis.

- **PDF** — formatted analysis report
- **CSV** — summary rows for languages and top files
- **JSON** — full raw result payload
- **README badge** — generates a `shields.io`-style LOC badge with copy-to-clipboard markdown ready to paste into any README

---

### Exclusion Filters

1. Open **⚙ Settings**
2. Toggle **Apply Excludes** on
3. Add file extensions to skip (e.g. `png, jpg, lock`) in **Exclude Extensions**
4. Add glob patterns (one per line) in **Exclude Paths**, e.g.:
   ```
   node_modules/**
   dist/**
   **/*.min.js
   ```
5. Click **Save Filters**

With **Apply Excludes** off, all files are analyzed (full scan).

### Per-Repo Filter Profiles

1. Open **⚙ Settings → Filters**
2. Set **Profile Scope** to `Current Repo` to save rules only for that repo
3. Use **Load** / **Delete** to manage saved profiles
4. Use **Preset Pack** → **Apply Preset** to quickly load `Frontend`, `Backend`, or `Code-only` rules

### Import `.gitignore`

1. Enter a repository and open **⚙ Settings**
2. Click **Import .gitignore**
3. Rules from the repo's root `.gitignore` are merged into the current filter draft
4. Click **Save Filters** to persist

### Export Results

After an analysis completes:

- Click **Export JSON** to download the full result payload
- Click **Export CSV** to download a summary with language and file rows

### Background Analysis

- Analysis runs in the background service worker — closing the popup does not stop it
- Reopen the popup to restore the last running or completed analysis
- A notification fires when analysis completes or fails

### Google Drive Sync

1. Open **⚙ Settings → Google Drive Sync**
2. Optionally enable **Sync GitHub token** to sync your token across browsers
3. Click **Link Drive** — data syncs automatically on change and on popup open
4. Use **Debug Sync Keys** to inspect raw syncable data if needed

---

## Limitations

- Very large repos (truncated git trees) may not be fully analyzable via the GitHub API
- Large repos may hit API rate limits without a token
- Language byte percentages come from GitHub's API and may differ slightly from line counts
- Analysis cache expires after 30 minutes (separate caches for full scan vs filtered runs)

---

## License

MIT
