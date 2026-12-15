// Every chatgpt.com DOM lookup lives here. When ChatGPT's page changes, fix this file only;
// see docs/chatgpt-dom.md for how to find replacement selectors.
globalThis.ASKGPT_DOM = (() => {
  const FORM = 'form[data-chatgpt-composer]';
  const STOP_LABEL = ':not([aria-label*="중지"]):not([aria-label*="Stop"])';
  const SEL = {
    composer: ['div.ProseMirror[contenteditable="true"]', '#prompt-textarea', 'form textarea'],
    // Any ProseMirror editor: the composer, and the box for editing a sent message.
    editor: 'div.ProseMirror[contenteditable="true"]',
    form: [FORM, 'form'],
    sendButton: [`${FORM} button[type="submit"]${STOP_LABEL}`, 'button[data-testid="send-button"]'],
    stopButton: [
      'button[data-testid="stop-button"]',
      `${FORM} button[aria-label*="중지"]`,
      `${FORM} button[aria-label*="Stop"]`,
    ],
    fileInput: ['input[type="file"]:not([accept^="image"])'],
    uploadProgress: [`${FORM} [role="progressbar"]`],
    projectRow: '[data-app-action-sidebar-project-label][data-app-action-sidebar-project-id]',
    // When the window is narrow ChatGPT collapses the sidebar and drops the project rows.
    openSidebar: ['button[aria-label="Open sidebar"]', 'button[aria-label="사이드바 열기"]', 'button[data-testid="open-sidebar-button"]'],
    // Chat title above the conversation; its menu has "Rename", which swaps the title for an input.
    chatTitleButton: ['button[data-chat-title-menu]'],
    menuItem: '[role="menu"] [role="menuitem"]',
    renameInput: ['input[data-inline-rename-input]'],
    closeSidebar: ['button[aria-label="Close sidebar"]', 'button[aria-label="사이드바 닫기"]', 'button[data-testid="close-sidebar-button"]'],
  };
  const UPLOAD_FAILED_TEXT = ['업로드 실패', 'Upload failed'];
  const RENAME_TEXT = ['이름 변경', 'Rename'];

  const first = (selectors, root = document) => {
    for (const s of selectors) {
      const el = root.querySelector(s);
      if (el) return el;
    }
    return null;
  };

  const firstVisible = (selectors) => {
    for (const s of selectors) {
      const el = [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().width > 0);
      if (el) return el;
    }
    return null;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sidebarShown = () => [...document.querySelectorAll('nav')].some((n) => {
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.left < innerWidth;
  });

  return {
    homeUrl: 'https://chatgpt.com/',
    composer: () => first(SEL.composer),
    composerText: (el) => (el.value !== undefined ? el.value : el.innerText).trim(),
    sendButton: () => first(SEL.sendButton),
    isGenerating: () => !!first(SEL.stopButton),
    // Zotero panel only. Each IME composition event (two per Hangul syllable) that bubbles up to
    // ChatGPT's React root makes React re-render the whole thread synchronously, markdown and KaTeX
    // included; under Gecko that freezes typing for 0.2-3 s (measured, see docs/chatgpt-dom.md).
    // ProseMirror handles composition on the editor element itself, so stopping the events there,
    // after ProseMirror's own listeners, keeps IME input intact and spares the re-render.
    isolateComposition() {
      if (globalThis.ASKGPT_COMPOSITION_ISOLATED) return;
      globalThis.ASKGPT_COMPOSITION_ISOLATED = true;
      const stop = (e) => e.stopPropagation();
      const attach = (el) => {
        if (!el || el.askgptIsolated) return;
        el.askgptIsolated = true;
        for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) el.addEventListener(type, stop);
      };
      document.addEventListener('focusin', (e) => attach(e.target.closest?.(SEL.editor)), true);
      attach(document.activeElement?.closest?.(SEL.editor));
    },
    fileInput: () => first(SEL.fileInput),
    form: () => first(SEL.form),
    isUploading: () => !!first(SEL.uploadProgress),
    uploadFailed: () => [...document.querySelectorAll('[role="alert"]')]
      .some((a) => UPLOAD_FAILED_TEXT.some((t) => a.innerText.includes(t))),
    // The chip shows the full file name; match its first characters in case it is truncated.
    hasAttachment(fileName) {
      const form = first(SEL.form);
      const stem = fileName.replace(/\.[^.]+$/, '').slice(0, 12);
      return !!form && form.innerText.includes(stem);
    },
    // project: a ChatGPT project URL, or the project's name as shown in the sidebar.
    projectId(project) {
      const fromUrl = /\/g\/(g-p-[0-9a-f]+)/.exec(project);
      if (fromUrl) return fromUrl[1];
      const row = [...document.querySelectorAll(SEL.projectRow)].find(
        (r) => r.getAttribute('data-app-action-sidebar-project-label').trim().toLowerCase() === project.trim().toLowerCase(),
      );
      return row ? row.getAttribute('data-app-action-sidebar-project-id') : null;
    },
    projectUrl(project) {
      if (/^https:\/\//.test(project)) return project;
      const id = this.projectId(project);
      return id ? `https://chatgpt.com/g/${id}/project` : null;
    },
    chatTitle: () => (first(SEL.chatTitleButton)?.innerText || '').trim(),
    // Radix menus open on pointerdown, not click.
    openChatTitleMenu() {
      const btn = first(SEL.chatTitleButton);
      if (!btn) return false;
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
      return true;
    },
    renameMenuItem: () => [...document.querySelectorAll(SEL.menuItem)]
      .find((e) => RENAME_TEXT.some((t) => e.innerText.trim().startsWith(t))) || null,
    renameInput: () => first(SEL.renameInput),
    // Like projectUrl, but opens a collapsed sidebar briefly to read the project rows.
    // The sidebar slides in; closing it (a click on its backdrop) only works once it has arrived.
    async findProjectUrl(project) {
      let url = this.projectUrl(project);
      if (url) return url;
      const open = firstVisible(SEL.openSidebar);
      if (!open) return null;
      open.click();
      for (let t = 0; t < 5000 && !(url && sidebarShown()); t += 200) {
        await sleep(200);
        url = url || this.projectUrl(project);
      }
      await sleep(300);
      url = url || this.projectUrl(project);
      const close = sidebarShown() && firstVisible(SEL.closeSidebar);
      if (close) {
        close.click();
        for (let t = 0; t < 3000 && sidebarShown(); t += 200) await sleep(200);
      }
      return url;
    },
  };
})();
