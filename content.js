(function () {
  const match = window.location.pathname.match(/^\/([^/]+\/[^/]+)(\/|$)/);
  if (match) {
    chrome.storage.local.set({ currentGithubRepo: match[1] });
  }
})();

async function fetchSessionJSON(apiPath) {
  const endpoints = [
    `https://api.github.com${apiPath}`,
    `https://github.com/api/v3${apiPath}`,
  ];

  let lastError = null;

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/vnd.github+json" },
        credentials: "include",
        cache: "no-store",
      });

      const body = await res.text();
      return {
        ok: res.ok,
        status: res.status,
        body,
        rateRemaining: res.headers.get("x-ratelimit-remaining"),
      };
    } catch (error) {
      lastError = error;
    }
  }

  return {
    ok: false,
    status: 0,
    body: "",
    error: lastError ? lastError.message : "Failed to fetch",
  };
}

async function fetchSessionText(url) {
  try {
    const res = await fetch(url, {
      credentials: "include",
      cache: "no-store",
    });

    if (!res.ok) return { ok: false, status: res.status, body: "" };

    return {
      ok: true,
      status: res.status,
      body: await res.text(),
    };
  } catch (error) {
    return { ok: false, status: 0, body: "", error: error.message };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GITHUB_SESSION_FETCH_JSON") {
    fetchSessionJSON(message.apiPath).then(sendResponse);
    return true;
  }

  if (message?.type === "GITHUB_SESSION_FETCH_TEXT") {
    fetchSessionText(message.url).then(sendResponse);
    return true;
  }

  return false;
});
