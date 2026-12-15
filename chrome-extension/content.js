(() => {
  const D = globalThis.ASKGPT_DOM;
  const DRIVER = globalThis.ASKGPT_DRIVER;
  // A job that needs another page survives the reload in storage.local; the token in
  // sessionStorage ensures only the tab that navigated picks it up.
  const TOKEN_KEY = 'askgpt.pendingToken';
  // A saved chat: /c/<uuid>. Right after the first message ChatGPT shows /c/local-chatgpt:<uuid> for a
  // moment before the server id; that temporary path must never be linked.
  const CHAT_PATH = /^\/(?:g\/[^/]+\/)?c\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const hooks = { focus: () => chrome.runtime.sendMessage({ type: 'focus' }) };
  let busy = false;
  let runToken = 0;

  function report(job, ok, message, extra = {}) {
    const body = { id: job.id, ok, message, paperKey: job.paperKey, ...extra };
    chrome.runtime.sendMessage({ type: 'status', body }).catch(() => {});
  }

  async function navigate(job, url) {
    const token = `askgpt.job.${Date.now()}.${Math.random().toString(36).slice(2)}`;
    await chrome.storage.local.set({ [token]: job });
    sessionStorage.setItem(TOKEN_KEY, token);
    location.href = url;
  }

  // The g-p-<hex>-<name> form sometimes lands on the project page when loaded directly; g-p-<hex> does not.
  const canonical = (url) => url && url.replace(/(\/g\/g-p-[0-9a-f]+)-[^/]+/i, '$1');
  const renameChat = (title) => DRIVER.renameChat(title).catch((e) => console.debug('[askgpt] rename failed', e));

  // A new chat gets its /c/<id> URL when its first message is sent, which for a quote may be minutes later.
  async function watchForChat(job, token) {
    const t0 = Date.now();
    while (token === runToken && Date.now() - t0 < 30 * 60 * 1000) {
      if (CHAT_PATH.test(location.pathname)) {
        report(job, true, '', { chatUrl: canonical(location.origin + location.pathname) });
        renameChat(job.chatTitle);
        return;
      }
      await sleep(1000);
    }
  }

  // Compare chats by their /c/<id>: the project part of the path has more than one form.
  const chatId = (path) => (/\/c\/([0-9a-z-]{8,})/i.exec(path || '') || [])[1] || path;

  // job.chatUrl: the paper's linked chat. Without one (or with newChat) a new chat is opened in the project.
  // Internal fields: _arrived (already on the right page), _fresh (new chat), _expect (chat path we loaded).
  async function handle(job) {
    busy = true;
    const token = ++runToken;
    try {
      // "Link the chat open in ChatGPT to this paper".
      if (job.type === 'link') {
        if (!CHAT_PATH.test(location.pathname)) throw new Error('No ChatGPT chat is open in this tab.');
        report(job, true, '', { chatUrl: canonical(location.origin + location.pathname) });
        renameChat(job.chatTitle);
        return;
      }
      if (job._expect) {
        // Give the client-side router time to settle on the chat (or away from it).
        for (let i = 0; i < 20 && chatId(location.pathname) !== chatId(job._expect); i++) await sleep(250);
        await sleep(800);
        // A chat that only lands on the project page once is not taken for deleted; try once more.
        if (chatId(location.pathname) !== chatId(job._expect) && !job._retried) {
          await navigate({ ...job, _retried: true }, location.origin + job._expect);
          return;
        }
        // Never unlink on a failed load: a wrong guess loses a good link. The user can unlink from the menu.
        if (chatId(location.pathname) !== chatId(job._expect)) {
          throw new Error('Could not open the ChatGPT chat linked to this paper. If it was deleted, right-click the summary button → Unlink chat.');
        }
      }
      if (!job._arrived) {
        if (job.newChat || !job.chatUrl) {
          let target = job.projectUrl || (job.project ? null : D.homeUrl);
          if (!target) {
            target = await D.findProjectUrl(job.project);
            if (!target) throw new Error(`Could not find the ChatGPT project "${job.project}". Open the ChatGPT sidebar and try again.`);
            if (!/^https:\/\//.test(job.project)) report(job, true, '', { projectName: job.project, projectUrl: target });
          }
          await navigate({ ...job, newChat: false, _arrived: true, _fresh: true }, target);
          return;
        }
        const want = new URL(canonical(job.chatUrl)).pathname;
        if (chatId(location.pathname) !== chatId(want)) {
          await navigate({ ...job, _arrived: true, _expect: want }, canonical(job.chatUrl));
          return;
        }
      }
      // The paper is attached only when a new chat was opened for it.
      if (job.prompt) await DRIVER.run(job._fresh ? job : { ...job, file: null }, hooks);
      report(job, true);
      if (job._fresh && job.paperKey) watchForChat(job, token);
    } catch (e) {
      report(job, false, e.message);
    } finally {
      busy = false;
    }
  }

  async function resumePending() {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) return;
    sessionStorage.removeItem(TOKEN_KEY);
    const { [token]: job } = await chrome.storage.local.get(token);
    await chrome.storage.local.remove(token);
    if (job) await handle(job);
  }

  async function pollLoop() {
    for (;;) {
      if (busy || document.visibilityState !== 'visible') {
        await sleep(1000);
        continue;
      }
      let res;
      try {
        res = await chrome.runtime.sendMessage({ type: 'poll' });
      } catch {
        return; // extension was reloaded; this content script is orphaned
      }
      if (res && res.error) await sleep(3000); // Zotero not running
      else if (res && res.data) await handle(res.data);
    }
  }

  resumePending().finally(pollLoop);
})();
