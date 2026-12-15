/* global Zotero, Services, ChromeUtils, Components, IOUtils, PathUtils, Panel */
// Queues jobs for the Chrome extension, which long-polls Zotero's local server (port 23119).

const PLUGIN_ID = 'ask-gpt@paper-read-assist';
const ROUTE = '/askgpt';
const POLL_TIMEOUT_MS = 20000;
// A poller that has not called within this window is treated as disconnected.
const POLLER_STALE_MS = POLL_TIMEOUT_MS + 10000;

// ChatGPT project for new paper chats: its sidebar name or URL; empty means a plain new chat.
const PROJECT_PREF = 'extensions.askgpt.project';
const DEFAULT_PROJECT = 'papers';

function projectSetting() {
  const pref = Zotero.Prefs.get(PROJECT_PREF, true);
  return typeof pref === 'string' ? pref.trim() : DEFAULT_PROJECT;
}

// Project name → URL, learned once from ChatGPT's sidebar (a handful of short entries).
const PROJECT_URLS_PREF = 'extensions.askgpt.projectUrls';

function projectUrls() {
  try {
    return JSON.parse(Zotero.Prefs.get(PROJECT_URLS_PREF, true) || '{}');
  } catch {
    return {};
  }
}

function rememberProjectUrl(project, url) {
  const urls = projectUrls();
  if (urls[project.toLowerCase()] === url) return;
  urls[project.toLowerCase()] = url;
  Zotero.Prefs.set(PROJECT_URLS_PREF, JSON.stringify(urls), true);
}

// Fields every job needs to find the paper's project.
function projectFields() {
  const project = projectSetting();
  const projectUrl = /^https:\/\//.test(project) ? project : projectUrls()[project.toLowerCase()];
  return { project, projectUrl };
}

// Paper ↔ ChatGPT chat links, keyed "<libraryID>/<itemKey>" of the paper (parent item if any).
// Kept in a plugin file in the Zotero data directory: local to this computer, never synced.
let chatLinksCache = {};
let chatLinksWrite = Promise.resolve();

function chatLinksPath() {
  return PathUtils.join(Zotero.DataDirectory.dir, 'askgpt', 'chats.json');
}

async function loadChatLinks() {
  try {
    chatLinksCache = await IOUtils.readJSON(chatLinksPath());
  } catch (e) {
    if (e.name !== 'NotFoundError') Zotero.logError(e);
    chatLinksCache = {};
  }
}

function chatLinks() {
  return chatLinksCache;
}

function setChatLink(paperKey, url) {
  if (url) chatLinksCache[paperKey] = CANONICAL_CHAT_URL(url);
  else delete chatLinksCache[paperKey];
  const path = chatLinksPath();
  const data = JSON.stringify(chatLinksCache, null, 1);
  chatLinksWrite = chatLinksWrite
    .then(async () => {
      await IOUtils.makeDirectory(PathUtils.parent(path), { ignoreExisting: true });
      await IOUtils.writeUTF8(path, data, { tmpPath: `${path}.tmp` });
    })
    .catch((e) => Zotero.logError(e));
}

function onChatCreated(paperKey, url) {
  if (chatLinks()[paperKey] === url) return;
  setChatLink(paperKey, url);
  notify('Linked this paper to the ChatGPT chat.');
}

// Summary prompts, one per language, editable in Zotero Settings → Ask GPT. {title} is the paper title.
// The language is chosen there or in the summary button's right-click menu.
const LANGUAGE_PREF = 'extensions.askgpt.summaryLanguage';
const LANGUAGES = [['Korean', '한국어 (Korean)'], ['English', 'English']];
const DEFAULT_LANGUAGE = 'Korean';
const PROMPT_PREFS = { Korean: 'extensions.askgpt.prompt.korean', English: 'extensions.askgpt.prompt.english' };
const DEFAULT_PROMPTS = {
  Korean: '첨부한 논문 「{title}」을 한국어로 요약해 주세요. 전문 용어는 번역하지 말고 영어 그대로 써 주세요.\n'
    + '1) 연구 질문과 동기 2) 방법 3) 핵심 결과 4) 한계와 열린 질문 순서로 정리하고, '
    + '각 항목마다 근거가 되는 섹션·그림·표 번호와 페이지를 표시해 주세요.',
  English: 'Summarize the attached paper "{title}".\n'
    + 'Cover 1) research question and motivation, 2) method, 3) key results, 4) limitations and open questions. '
    + 'For each point, cite the section, figure or table number and the page it comes from.',
};

function summaryLanguage() {
  const pref = Zotero.Prefs.get(LANGUAGE_PREF, true);
  return PROMPT_PREFS[pref] ? pref : DEFAULT_LANGUAGE;
}

function summaryPrompt(title) {
  const language = summaryLanguage();
  const pref = Zotero.Prefs.get(PROMPT_PREFS[language], true);
  const template = typeof pref === 'string' && pref.trim() ? pref : DEFAULT_PROMPTS[language];
  return template.replaceAll('{title}', title);
}

// The settings pane shows prefs as they are stored, so unset ones get their defaults. Its "Reset"
// buttons clear a prompt pref, and the observer below puts the default back.
function setDefaultPrefs() {
  const defaults = {
    [LANGUAGE_PREF]: DEFAULT_LANGUAGE,
    [PROJECT_PREF]: DEFAULT_PROJECT,
    [PANEL_REFRESH_PREF]: String(PANEL_REFRESH_DEFAULT),
  };
  for (const [language, pref] of Object.entries(PROMPT_PREFS)) defaults[pref] = DEFAULT_PROMPTS[language];
  for (const [pref, value] of Object.entries(defaults)) {
    if (typeof Zotero.Prefs.get(pref, true) !== 'string') Zotero.Prefs.set(pref, value, true);
  }
}

let prefObservers = [];

let Timer;
let queue = [];
let waiter = null;
let lastPollAt = 0;
let nextJobId = 1;

function pollerConnected() {
  return !!waiter || Date.now() - lastPollAt < POLLER_STALE_MS;
}

function enqueue(job) {
  job.id = nextJobId++;
  if (waiter) waiter.resolve(job);
  else queue.push(job);
  return pollerConnected();
}

function PollEndpoint() {}
PollEndpoint.prototype = {
  supportedMethods: ['POST'],
  supportedDataTypes: ['application/json'],
  init(req) {
    lastPollAt = Date.now();
    if (queue.length) return [200, 'application/json', JSON.stringify(queue.shift())];
    if (waiter) waiter.resolve(null);
    return new Promise((resolve) => {
      const w = {
        resolve(job) {
          Timer.clearTimeout(w.timer);
          if (waiter === w) waiter = null;
          lastPollAt = Date.now();
          resolve(job ? [200, 'application/json', JSON.stringify(job)] : 204);
        },
      };
      w.timer = Timer.setTimeout(() => w.resolve(null), POLL_TIMEOUT_MS);
      waiter = w;
    });
  },
};

function StatusEndpoint() {}
StatusEndpoint.prototype = {
  supportedMethods: ['POST'],
  supportedDataTypes: ['application/json'],
  init(req) {
    const { ok, message, paperKey, chatUrl, projectName, projectUrl } = req.data || {};
    if (projectName && projectUrl) rememberProjectUrl(projectName, projectUrl);
    if (paperKey && chatUrl) onChatCreated(paperKey, chatUrl);
    if (!ok) notify(`ChatGPT request failed: ${message || 'unknown error'}`, true);
    return 204;
  },
};

function notify(message, isError = false) {
  const pw = new Zotero.ProgressWindow({ closeOnClick: true });
  pw.changeHeadline('Ask GPT');
  pw.addDescription(message);
  pw.show();
  pw.startCloseTimer(isError ? 8000 : 3000);
}

function paperInfo(reader) {
  const item = Zotero.Items.get(reader.itemID);
  const parent = item.parentItem;
  const title = (parent && parent.getField('title')) || item.getField('title') || item.getDisplayTitle();
  const paper = parent || item;
  return { item, title, chatName: chatName(paper, title), paperKey: `${paper.libraryID}/${paper.key}` };
}

// ChatGPT chat name: "<first author> <year> · <short title>", e.g. "Wiedemer 2023 · Provable Compositional Generalization".
// The short title is Zotero's Short Title, else the title before a colon, cut to about 40 characters.
const CHAT_NAME_TITLE_MAX = 40;
function chatName(paper, title) {
  const field = (name) => {
    try { return paper.getField(name) || ''; } catch (e) { return ''; }
  };
  let author = '';
  try {
    const primary = Zotero.CreatorTypes.getPrimaryIDForType(paper.itemTypeID);
    const creators = paper.getCreators();
    const first = creators.find((c) => c.creatorTypeID === primary) || creators[0];
    if (first) author = first.lastName || first.name || '';
  } catch (e) {}
  const year = (/\b(\d{4})\b/.exec(field('date')) || [])[1] || '';
  let short = (field('shortTitle') || title.split(/:\s/)[0]).trim();
  if (short.length > CHAT_NAME_TITLE_MAX) {
    short = short.slice(0, CHAT_NAME_TITLE_MAX + 1).replace(/\s+\S*$/, '').replace(/[\s,;:–-]+$/, '') + '…';
  }
  return [[author, year].filter(Boolean).join(' '), short].filter(Boolean).join(' · ');
}

function quote(text) {
  return text.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
}

async function readAttachment(item) {
  const path = await item.getFilePathAsync();
  if (!path) throw new Error('The attachment file is not available locally.');
  const bytes = await IOUtils.read(path);
  let base64;
  if (typeof bytes.toBase64 === 'function') {
    base64 = bytes.toBase64();
  } else {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    base64 = btoa(bin);
  }
  return { name: PathUtils.filename(path), mime: item.attachmentContentType || 'application/pdf', base64 };
}

// Jobs go to the Zotero ChatGPT panel when it is open, otherwise to the Chrome extension queue.
// Returns a short status for the user.
async function deliver(job) {
  const where = Panel.isOpen() ? 'panel' : 'chrome';
  Zotero.debug(`[askgpt] ${job.type} → ${where} (linked chat: ${job.chatUrl || 'none'})`);
  if (where === 'panel') {
    await Panel.run(job);
    return 'panel';
  }
  return enqueue(job) ? 'chrome' : 'waiting';
}

// Puts the quote into the ChatGPT composer without sending; the user types the question there.
function onSelectionPopup({ reader, doc, params, append }) {
  const ann = params.annotation || {};
  const text = (ann.text || '').trim();
  if (!text) return;
  const pageIndex = ann.position && ann.position.pageIndex;
  const page = ann.pageLabel || (Number.isInteger(pageIndex) ? String(pageIndex + 1) : '?');

  const btn = doc.createElement('button');
  btn.className = 'toolbar-button wide-button';
  btn.textContent = 'Ask GPT';
  btn.title = 'Quote the selection in the ChatGPT composer (not sent)';
  btn.addEventListener('click', async () => {
    const { item, title, chatName, paperKey } = paperInfo(reader);
    try {
      // A new chat (no link, or the linked one was deleted) gets the paper attached; the runner drops
      // the file when the quote lands in an existing chat.
      const file = await readAttachment(item).catch((e) => {
        Zotero.logError(e);
        return null;
      });
      const where = await deliver({
        type: 'quote', send: false, ...projectFields(), paperKey, chatTitle: chatName, chatUrl: chatLinks()[paperKey], file, prompt: `[Paper: ${title} · p.${page}]\n${quote(text)}\n\n`,
      });
      btn.textContent = where === 'waiting' ? 'Ask GPT (waiting for ChatGPT tab)' : 'Ask GPT ✓';
      notify(where === 'panel' ? 'Quoted in the ChatGPT panel.'
        : where === 'chrome' ? 'Sent the quote to ChatGPT in Chrome (panel is closed).'
          : 'No ChatGPT tab is connected (panel is closed).', where === 'waiting');
    } catch (e) {
      Zotero.logError(e);
      notify(`Ask GPT failed: ${e.message}`, true);
    }
  });
  append(btn);
}

// With a linked chat this only opens it; force (Shift+click) starts a new summary chat.
async function summarize(reader, force) {
  try {
    const { item, title, chatName, paperKey } = paperInfo(reader);
    const link = chatLinks()[paperKey];
    if (link && !force) {
      const where = await deliver({ type: 'open', ...projectFields(), paperKey, chatUrl: link });
      if (where === 'waiting') notify('No ChatGPT tab is connected.', true);
      else notify('Opened the chat already linked to this paper. Shift+click to summarize again.');
      return;
    }
    const file = await readAttachment(item);
    const job = { type: 'summarize', send: true, newChat: true, ...projectFields(), paperKey, chatTitle: chatName, prompt: summaryPrompt(title), file };
    if (Panel.isOpen()) notify('Attaching the paper and asking for a summary in the ChatGPT panel.');
    const where = await deliver(job);
    if (where === 'chrome') notify('Sent the paper and summary request to ChatGPT in Chrome.');
    if (where === 'waiting') notify('No ChatGPT tab is connected. It will be sent once a chatgpt.com tab or the ChatGPT panel is open.', true);
  } catch (e) {
    notify(`Summary request failed: ${e.message}`, true);
  }
}

// 16px stroke icons. Set as markup, the way other reader-toolbar plugins do in Zotero 10.
const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" '
  + 'stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">';
const ICONS = {
  // Document with a sparkle: summarize this paper.
  summarize: SVG_OPEN
    + '<path d="M9.5 1.75H4.25a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V5z"/>'
    + '<path d="M9.5 1.75V5h3.25"/><path d="M5.5 8h3M5.5 10.5h5"/>'
    + '<path d="M12.5 9.75l.45 1.05 1.05.45-1.05.45-.45 1.05-.45-1.05-1.05-.45 1.05-.45z" fill="currentColor"/></svg>',
  // Window with a right sidebar: toggle the ChatGPT panel.
  // Speech bubble.
  panel: SVG_OPEN + '<path d="M3.25 2.25h9.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H7.5l-3 2.5v-2.5H3.25a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5z"/>'
    + '<path d="M5 6.75h.01M8 6.75h.01M11 6.75h.01" stroke-width="1.75"/></svg>',
};

function iconButton(doc, icon, title) {
  const btn = doc.createElement('button');
  btn.className = 'toolbar-button askgpt-button';
  btn.tabIndex = -1;
  btn.title = title;
  btn.innerHTML = ICONS[icon];
  return btn;
}

function summarizeTooltip(reader) {
  return chatLinks()[paperInfo(reader).paperKey]
    ? 'GPT summary · linked chat\nClick: open chat / Shift+click: summarize again / Right-click: menu'
    : 'GPT summary · no linked chat\nClick: attach paper and summarize / Right-click: menu';
}

// Links whatever chat is open (panel if open, else the Chrome tab) to the paper and names it after it.
async function linkCurrentChat(reader) {
  const { chatName, paperKey } = paperInfo(reader);
  if (Panel.isOpen()) {
    const url = Panel.currentChatUrl();
    if (!url) {
      notify('No ChatGPT chat is open in the panel.', true);
      return;
    }
    onChatCreated(paperKey, url);
    Panel.renameCurrentChat(chatName);
    return;
  }
  if (!enqueue({ type: 'link', paperKey, chatTitle: chatName })) notify('No ChatGPT tab is connected.', true);
}

function showLinkMenu(reader, event) {
  const doc = Zotero.getMainWindow().document;
  doc.getElementById('askgpt-link-menu')?.remove();
  const { paperKey } = paperInfo(reader);
  const linked = !!chatLinks()[paperKey];
  const popup = doc.createXULElement('menupopup');
  popup.id = 'askgpt-link-menu';
  const add = (label, onCommand, enabled = true) => {
    const item = doc.createXULElement('menuitem');
    item.setAttribute('label', label);
    if (!enabled) item.setAttribute('disabled', 'true');
    item.addEventListener('command', onCommand);
    popup.append(item);
  };
  add('Open linked chat', () => summarize(reader, false), linked);
  add('Summarize again (attach paper)', () => summarize(reader, true));
  add('Link the chat open in ChatGPT to this paper', () => linkCurrentChat(reader));
  add('Unlink chat', () => {
    setChatLink(paperKey, null);
    notify('Unlinked this paper from its ChatGPT chat.');
  }, linked);
  popup.append(doc.createXULElement('menuseparator'));
  const current = summaryLanguage();
  for (const [value, label] of LANGUAGES) {
    const mi = doc.createXULElement('menuitem');
    mi.setAttribute('type', 'radio');
    mi.setAttribute('label', `Summary language: ${label}`);
    if (value === current) mi.setAttribute('checked', 'true');
    mi.addEventListener('command', () => Zotero.Prefs.set(LANGUAGE_PREF, value, true));
    popup.append(mi);
  }
  (doc.querySelector('popupset') || doc.documentElement).append(popup);
  popup.openPopupAtScreen(event.screenX, event.screenY, true);
}

// A throw here would also break other plugins' sections in the same toolbar, so log instead.
function onToolbar(event) {
  try {
    renderToolbar(event);
  } catch (e) {
    Zotero.logError(e);
  }
}

function renderToolbar({ reader, doc, append }) {
  const summary = iconButton(doc, 'summarize', summarizeTooltip(reader));
  summary.addEventListener('mouseenter', () => { summary.title = summarizeTooltip(reader); });
  summary.addEventListener('click', (e) => summarize(reader, e.shiftKey));
  summary.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    showLinkMenu(reader, e);
  });
  const panel = iconButton(doc, 'panel', 'Show/hide ChatGPT panel');
  panel.addEventListener('click', () => Panel.toggle());
  // Each append() becomes its own section; two buttons in one section stack vertically.
  append(summary);
  append(panel);
}

// The reader renders its plugin toolbar area once per tab, so tabs restored before this plugin
// registered never call onToolbar; add the buttons to those directly.
async function addToolbarToOpenReaders() {
  for (const reader of Zotero.Reader._readers) {
    try {
      await reader._initPromise;
      const sections = reader._iframeWindow?.document.querySelector('.toolbar .custom-sections');
      if (!sections || sections.querySelector('.askgpt-button')) continue;
      const append = (...args) => {
        const section = sections.ownerDocument.createElement('div');
        section.className = 'section';
        section.append(...Components.utils.cloneInto(args, reader._iframeWindow, { wrapReflectors: true }));
        sections.append(section);
      };
      onToolbar({ reader, doc: sections.ownerDocument, append });
    } catch (e) {
      Zotero.logError(e);
    }
  }
}

function removeToolbarFromOpenReaders() {
  for (const reader of Zotero.Reader._readers) {
    const doc = reader._iframeWindow?.document;
    if (!doc) continue;
    for (const btn of doc.querySelectorAll('.askgpt-button')) {
      const section = btn.closest('.section');
      if (section && !section.querySelector(':not(.askgpt-button):not(.askgpt-button *)')) section.remove();
      else btn.remove();
    }
  }
}

function install() {}
function uninstall() {}

function onMainWindowLoad({ window }) {
  Panel.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  Panel.removeFromWindow(window);
}

async function startup({ rootURI }) {
  Timer = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');
  Services.scriptloader.loadSubScript(rootURI + 'panel.js');
  Panel.onChatCreated = onChatCreated;
  Panel.onProjectResolved = rememberProjectUrl;
  await Zotero.initializationPromise;
  setDefaultPrefs();
  prefObservers = Object.values(PROMPT_PREFS).map((pref) => Zotero.Prefs.registerObserver(pref, setDefaultPrefs, true));
  Zotero.Reader.registerEventListener('renderTextSelectionPopup', onSelectionPopup, PLUGIN_ID);
  Zotero.Reader.registerEventListener('renderToolbar', onToolbar, PLUGIN_ID);
  await loadChatLinks();
  Panel.register(rootURI);
  for (const win of Zotero.getMainWindows()) Panel.addToWindow(win);
  Zotero.Server.Endpoints[`${ROUTE}/poll`] = PollEndpoint;
  Zotero.Server.Endpoints[`${ROUTE}/status`] = StatusEndpoint;
  addToolbarToOpenReaders();
  // Shown in Zotero → Settings; Zotero removes it when the plugin shuts down.
  Zotero.PreferencePanes.register({ pluginID: PLUGIN_ID, src: rootURI + 'prefs.xhtml', label: 'Ask GPT' })
    .catch((e) => Zotero.logError(e));
}

function shutdown() {
  for (const symbol of prefObservers) Zotero.Prefs.unregisterObserver(symbol);
  prefObservers = [];
  delete Zotero.Server.Endpoints[`${ROUTE}/poll`];
  delete Zotero.Server.Endpoints[`${ROUTE}/status`];
  Zotero.Reader.unregisterEventListener('renderTextSelectionPopup', onSelectionPopup);
  Zotero.Reader.unregisterEventListener('renderToolbar', onToolbar);
  removeToolbarFromOpenReaders();
  if (waiter) waiter.resolve(null);
  queue = [];
  for (const win of Zotero.getMainWindows()) Panel.removeFromWindow(win);
  Panel.unregister();
}
