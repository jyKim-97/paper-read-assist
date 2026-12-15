/* global Zotero, Services, ChromeUtils, Components */
// ChatGPT panel docked at the right edge of Zotero's main window, shared by all tabs.
// Loaded into bootstrap.js's scope.

var PANEL_ACTOR = 'AskGPT';
var PANEL_GROUP = 'askgpt';
var PANEL_HOME = 'https://chatgpt.com/';
var PANEL_WIDTH_PREF = 'extensions.askgpt.panelWidth';
var PANEL_OPEN_PREF = 'extensions.askgpt.panelOpen';

// A saved chat: /c/<uuid>. Right after the first message ChatGPT shows /c/local-chatgpt:<uuid> for a
// moment before the server id; that temporary path must never be linked.
var PANEL_CHAT_PATH = /^\/(?:g\/[^/]+\/)?c\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;

var CHAT_NOT_OPENED = 'Could not open the ChatGPT chat linked to this paper. If it was deleted, '
  + 'right-click the summary button → Unlink chat (or open the right chat and choose "Link the chat open in ChatGPT").';

var PROJECT_NOT_FOUND = (project) => `Could not find the ChatGPT project "${project}". `
  + 'Widen the panel or open the ChatGPT sidebar and try again (it is remembered once found).';

// Compare chats by their /c/<id>: ChatGPT writes the project part of the path in more than one form
// (g-p-<hex> or g-p-<hex>-<name>), so whole paths of the same chat can differ.
var PANEL_CHAT_ID = (path) => (/\/c\/([0-9a-z-]{8,})/i.exec(path || '') || [])[1] || path;
// The g-p-<hex>-<name> form sometimes lands on the project page when loaded directly; g-p-<hex> does not.
var CANONICAL_CHAT_URL = (url) => url && url.replace(/(\/g\/g-p-[0-9a-f]+)-[^/]+/i, '$1');

var Panel = {
  _chromeHandle: null,
  _runToken: 0,
  // Set by bootstrap.js to record paper ↔ chat links.
  onChatCreated: null,
  onProjectResolved: null,

  register(rootURI) {
    const aomStartup = Components.classes['@mozilla.org/addons/addon-manager-startup;1']
      .getService(Components.interfaces.amIAddonManagerStartup);
    this._chromeHandle = aomStartup.registerChrome(Services.io.newURI(rootURI + 'manifest.json'), [
      ['content', 'askgpt', 'content/'],
    ]);
    ChromeUtils.registerWindowActor(PANEL_ACTOR, {
      // DOMContentLoaded: the child sets up each page (see ASKGPT_DOM.isolateComposition).
      child: { esModuleURI: 'chrome://askgpt/content/AskGPTChild.mjs', events: { DOMContentLoaded: {} } },
      matches: ['https://chatgpt.com/*'],
      messageManagerGroups: [PANEL_GROUP],
    });
  },

  unregister() {
    ChromeUtils.unregisterWindowActor(PANEL_ACTOR);
    if (this._chromeHandle) this._chromeHandle.destruct();
    this._chromeHandle = null;
  },

  addToWindow(win) {
    const doc = win.document;
    const contextPane = doc.getElementById('zotero-context-pane');
    if (!contextPane || doc.getElementById('askgpt-pane')) return;

    const splitter = doc.createXULElement('splitter');
    splitter.id = 'askgpt-splitter';
    for (const [k, v] of Object.entries({
      orient: 'horizontal', resizebefore: 'flex', resizeafter: 'closest', collapse: 'after',
    })) splitter.setAttribute(k, v);
    splitter.append(doc.createXULElement('grippy'));

    const pane = doc.createXULElement('vbox');
    pane.id = 'askgpt-pane';
    pane.setAttribute('width', String(Zotero.Prefs.get(PANEL_WIDTH_PREF, true) || 480));
    pane.style.minWidth = '280px';

    // A thin bar with a reload button, for when typing gets slow before the automatic reload.
    const bar = doc.createXULElement('hbox');
    bar.id = 'askgpt-bar';
    bar.setAttribute('align', 'center');
    bar.setAttribute('pack', 'end');
    const reload = doc.createXULElement('toolbarbutton');
    reload.id = 'askgpt-reload';
    reload.setAttribute('image', 'chrome://global/skin/icons/reload.svg');
    reload.setAttribute('tooltiptext', 'Reload ChatGPT');
    reload.style.cssText = '-moz-context-properties: fill; fill: currentColor; padding: 2px; margin: 0;';
    reload.addEventListener('command', () => this.reload(win));
    bar.append(reload);
    pane.append(bar);

    const browser = doc.createXULElement('browser');
    browser.id = 'askgpt-browser';
    for (const [k, v] of Object.entries({
      type: 'content', remote: 'true', maychangeremoteness: 'true', flex: '1',
      disableglobalhistory: 'true', messagemanagergroup: PANEL_GROUP,
    })) browser.setAttribute(k, v);
    pane.append(browser);

    contextPane.after(splitter, pane);
    this._setOpen(win, Zotero.Prefs.get(PANEL_OPEN_PREF, true) === true);
  },

  removeFromWindow(win) {
    const doc = win.document;
    const pane = doc.getElementById('askgpt-pane');
    if (pane && !pane.collapsed) Zotero.Prefs.set(PANEL_WIDTH_PREF, Math.round(pane.getBoundingClientRect().width), true);
    for (const id of ['askgpt-splitter', 'askgpt-pane']) doc.getElementById(id)?.remove();
  },

  isOpen(win = Zotero.getMainWindow()) {
    const pane = win && win.document.getElementById('askgpt-pane');
    return !!pane && !pane.collapsed;
  },

  toggle(win = Zotero.getMainWindow()) {
    this._setOpen(win, !this.isOpen(win));
  },

  _setOpen(win, open) {
    const doc = win.document;
    const pane = doc.getElementById('askgpt-pane');
    const splitter = doc.getElementById('askgpt-splitter');
    if (!pane) return;
    if (!open && !pane.collapsed) {
      Zotero.Prefs.set(PANEL_WIDTH_PREF, Math.round(pane.getBoundingClientRect().width), true);
    }
    pane.collapsed = !open;
    splitter.hidden = !open;
    splitter.setAttribute('state', open ? 'open' : 'collapsed');
    Zotero.Prefs.set(PANEL_OPEN_PREF, open, true);
    const browser = doc.getElementById('askgpt-browser');
    if (open && browser.currentURI?.spec === 'about:blank') this._load(browser, PANEL_HOME);
  },

  _load(browser, url) {
    browser.loadURI(Services.io.newURI(url), {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
  },

  // The panel's reload button.
  reload(win = Zotero.getMainWindow()) {
    const browser = win.document.getElementById('askgpt-browser');
    if (!browser || browser.currentURI?.spec === 'about:blank') return;
    Zotero.debug('[askgpt] panel: reload (button)');
    browser.reload();
  },

  async _eval(browser, expr, args) {
    let actor;
    try {
      actor = browser.browsingContext.currentWindowGlobal.getActor(PANEL_ACTOR);
    } catch {
      throw new Error('The ChatGPT panel is not on a chatgpt.com page (check that you are logged in)');
    }
    return actor.sendQuery('eval', { expr, args });
  },

  _path(browser) {
    return browser.currentURI?.filePath || '';
  },

  async _loadUntil(browser, url, ok, ms = 15000) {
    this._load(browser, url);
    const t0 = Date.now();
    await Zotero.Promise.delay(500);
    while (Date.now() - t0 < ms && !ok()) await Zotero.Promise.delay(250);
    if (ok()) await Zotero.Promise.delay(800);
  },

  async _loadAndSettle(browser, url) {
    this._load(browser, url);
    const t0 = Date.now();
    await Zotero.Promise.delay(800);
    while (Date.now() - t0 < 30000) {
      if (!browser.webProgress?.isLoadingDocument && browser.currentURI?.spec !== 'about:blank') break;
      await Zotero.Promise.delay(300);
    }
    // ChatGPT may still redirect client-side (e.g. a deleted chat), so let the URL settle.
    await Zotero.Promise.delay(1200);
  },

  async _projectUrl(browser, job) {
    const project = job.project;
    if (!project) return PANEL_HOME;
    if (job.projectUrl) return job.projectUrl;
    if (/^https:\/\//.test(project)) return project;
    const url = await this._eval(browser, 'ASKGPT_DOM.findProjectUrl(__args)', project);
    if (!url) throw new Error(PROJECT_NOT_FOUND(project));
    if (this.onProjectResolved) this.onProjectResolved(project, url);
    return url;
  },

  // job.chatUrl: the paper's linked chat. Without one (or with newChat) a new chat is opened in the
  // project, and its URL is reported through onChatCreated once ChatGPT creates it.
  async run(job) {
    const doc = Zotero.getMainWindow().document;
    const browser = doc.getElementById('askgpt-browser');
    const token = ++this._runToken;
    let fresh = !!job.newChat || !job.chatUrl;
    if (!fresh) {
      const url = CANONICAL_CHAT_URL(job.chatUrl);
      const want = Services.io.newURI(url).filePath;
      const here = () => PANEL_CHAT_ID(this._path(browser)) === PANEL_CHAT_ID(want);
      // Wait for the chat itself rather than for loading to end: ChatGPT keeps the document loading.
      for (let i = 0; i < 2 && !here(); i++) await this._loadUntil(browser, url, here);
      if (!here()) {
        // Never unlink on a failed load: a wrong guess loses a good link. The user can unlink from the menu.
        Zotero.debug(`[askgpt] panel: linked chat ${want} did not open (at ${this._path(browser)})`);
        throw new Error(CHAT_NOT_OPENED);
      }
    }
    if (fresh) {
      const url = await this._projectUrl(browser, job);
      Zotero.debug(`[askgpt] panel: opening new chat at ${url}`);
      await this._loadAndSettle(browser, url);
    }
    Zotero.debug(`[askgpt] panel: running ${job.type} at ${this._path(browser)}`);
    if (job.prompt) {
      if (!job.send) browser.focus();
      const error = await this._eval(
        browser,
        'ASKGPT_DRIVER.run(__args).then(() => "", (e) => String((e && e.message) || e))',
        // The paper is attached only when a new chat was opened for it.
        { ...job, newChat: false, file: fresh ? job.file : null },
      );
      if (error) throw new Error(error);
    }
    if (fresh && job.paperKey) this._watchForChat(browser, job.paperKey, token, job.chatTitle);
  },

  // The chat open in the panel, or null.
  currentChatUrl() {
    const browser = Zotero.getMainWindow().document.getElementById('askgpt-browser');
    const path = browser && this._path(browser);
    return path && PANEL_CHAT_PATH.test(path) ? CANONICAL_CHAT_URL('https://chatgpt.com' + path) : null;
  },

  // Renames the open chat after the paper; a failure only costs the name.
  renameCurrentChat(title) {
    const browser = Zotero.getMainWindow().document.getElementById('askgpt-browser');
    this._eval(browser, 'ASKGPT_DRIVER.renameChat(__args).then(() => "", (e) => String((e && e.message) || e))', title)
      .then((error) => error && Zotero.debug(`[askgpt] panel: rename failed: ${error}`))
      .catch((e) => Zotero.debug(`[askgpt] panel: rename failed: ${e}`));
  },

  // A new chat gets its /c/<id> URL when its first message is sent, which for a quote may be minutes later.
  async _watchForChat(browser, paperKey, token, title) {
    const t0 = Date.now();
    while (token === this._runToken && Date.now() - t0 < 30 * 60 * 1000) {
      const path = this._path(browser);
      if (PANEL_CHAT_PATH.test(path)) {
        if (this.onChatCreated) this.onChatCreated(paperKey, CANONICAL_CHAT_URL('https://chatgpt.com' + path));
        this.renameCurrentChat(title);
        return;
      }
      await Zotero.Promise.delay(1000);
    }
  },
};
