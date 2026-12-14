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
  if (url) chatLinksCache[paperKey] = url;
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
  notify('이 논문을 방금 만든 ChatGPT 대화와 연결했습니다.');
}

const PROMPTS = {
  summarize: (title) =>
    `첨부한 논문 「${title}」을 한국어로 요약해 주세요.\n` +
    '1) 연구 질문과 동기 2) 방법 3) 핵심 결과 4) 한계와 열린 질문 순서로 정리하고, ' +
    '각 항목마다 근거가 되는 섹션·그림·표 번호와 페이지를 표시해 주세요.',
};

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
    const { ok, message, paperKey, chatUrl, stale, projectName, projectUrl } = req.data || {};
    if (projectName && projectUrl) rememberProjectUrl(projectName, projectUrl);
    if (paperKey && chatUrl) onChatCreated(paperKey, chatUrl);
    if (paperKey && stale) setChatLink(paperKey, null);
    if (!ok) notify(`ChatGPT 전송 실패: ${message || '알 수 없는 오류'}`, true);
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
  return { item, title, paperKey: `${paper.libraryID}/${paper.key}` };
}

function quote(text) {
  return text.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
}

async function readAttachment(item) {
  const path = await item.getFilePathAsync();
  if (!path) throw new Error('첨부 파일이 로컬에 없습니다.');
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
  btn.title = '선택한 문장을 ChatGPT 입력창에 인용합니다 (전송하지 않음)';
  btn.addEventListener('click', async () => {
    const { item, title, paperKey } = paperInfo(reader);
    try {
      // A new chat (no link, or the linked one was deleted) gets the paper attached; the runner drops
      // the file when the quote lands in an existing chat.
      const file = await readAttachment(item).catch((e) => {
        Zotero.logError(e);
        return null;
      });
      const where = await deliver({
        type: 'quote', send: false, ...projectFields(), paperKey, chatUrl: chatLinks()[paperKey], file, prompt: `[논문: ${title} · p.${page}]\n${quote(text)}\n\n`,
      });
      btn.textContent = where === 'waiting' ? 'Ask GPT (ChatGPT 탭 대기 중)' : 'Ask GPT ✓';
      notify(where === 'panel' ? 'ChatGPT 패널 입력창에 인용을 넣었습니다.'
        : where === 'chrome' ? 'Chrome의 ChatGPT로 인용을 보냈습니다 (패널이 닫혀 있음).'
          : 'ChatGPT 탭이 연결되지 않았습니다 (패널이 닫혀 있음).', where === 'waiting');
    } catch (e) {
      Zotero.logError(e);
      notify(`Ask GPT 실패: ${e.message}`, true);
    }
  });
  append(btn);
}

// With a linked chat this only opens it; force (Shift+click) starts a new summary chat.
async function summarize(reader, force) {
  try {
    const { item, title, paperKey } = paperInfo(reader);
    const link = chatLinks()[paperKey];
    if (link && !force) {
      const where = await deliver({ type: 'open', ...projectFields(), paperKey, chatUrl: link });
      if (where === 'waiting') notify('ChatGPT 탭이 연결되지 않았습니다.', true);
      else notify('이미 요약한 대화로 이동했습니다. 새로 요약하려면 Shift+클릭하세요.');
      return;
    }
    const file = await readAttachment(item);
    const job = { type: 'summarize', send: true, newChat: true, ...projectFields(), paperKey, prompt: PROMPTS.summarize(title), file };
    if (Panel.isOpen()) notify('ChatGPT 패널에 논문을 첨부하고 요약을 요청합니다.');
    const where = await deliver(job);
    if (where === 'chrome') notify('Chrome의 ChatGPT로 논문과 요약 요청을 보냈습니다.');
    if (where === 'waiting') notify('ChatGPT 탭이 연결되지 않았습니다. chatgpt.com 탭을 열거나 ChatGPT 패널을 켜면 전송됩니다.', true);
  } catch (e) {
    notify(`요약 요청 실패: ${e.message}`, true);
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
  panel: SVG_OPEN + '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5"/><path d="M9.75 2.75v10.5"/></svg>',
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
    ? 'GPT 요약 · 연결된 대화 있음\n클릭: 대화 열기 / Shift+클릭: 새로 요약 / 우클릭: 메뉴'
    : 'GPT 요약 · 연결된 대화 없음\n클릭: 논문을 첨부해 요약 / 우클릭: 메뉴';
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
  add('연결된 대화 열기', () => summarize(reader, false), linked);
  add('새로 요약 (논문 첨부)', () => summarize(reader, true));
  add('대화 연결 해제', () => {
    setChatLink(paperKey, null);
    notify('이 논문과 ChatGPT 대화의 연결을 해제했습니다.');
  }, linked);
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
  const panel = iconButton(doc, 'panel', 'ChatGPT 패널 열기/닫기');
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
  Panel.onChatStale = (paperKey) => setChatLink(paperKey, null);
  Panel.onProjectResolved = rememberProjectUrl;
  await Zotero.initializationPromise;
  Zotero.Reader.registerEventListener('renderTextSelectionPopup', onSelectionPopup, PLUGIN_ID);
  Zotero.Reader.registerEventListener('renderToolbar', onToolbar, PLUGIN_ID);
  await loadChatLinks();
  Panel.register(rootURI);
  for (const win of Zotero.getMainWindows()) Panel.addToWindow(win);
  Zotero.Server.Endpoints[`${ROUTE}/poll`] = PollEndpoint;
  Zotero.Server.Endpoints[`${ROUTE}/status`] = StatusEndpoint;
  addToolbarToOpenReaders();
}

function shutdown() {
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
