// Proxies content-script requests to Zotero: page-origin fetches from chatgpt.com would hit CORS,
// and Zotero rejects browser requests without the Zotero-Allowed-Request header.
const ZOTERO = 'http://127.0.0.1:23119/askgpt';
const PATHS = { poll: '/poll', status: '/status' };

async function post(path, body) {
  const res = await fetch(ZOTERO + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Zotero-Allowed-Request': '1' },
    body: JSON.stringify(body || {}),
  });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`Zotero responded ${res.status}`);
  return res.json();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'focus' && sender.tab) {
    Promise.all([
      chrome.windows.update(sender.tab.windowId, { focused: true }),
      chrome.tabs.update(sender.tab.id, { active: true }),
    ]).then(() => sendResponse({}), (err) => sendResponse({ error: String(err) }));
    return true;
  }
  const path = PATHS[msg && msg.type];
  if (!path) return false;
  post(path, msg.body).then(
    (data) => sendResponse({ data }),
    (err) => sendResponse({ error: String((err && err.message) || err) }),
  );
  return true;
});
