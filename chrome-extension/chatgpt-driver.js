// Page-side job runner shared by the Chrome content script and the Zotero panel sandbox.
// Requires chatgpt-dom.js to be loaded first.
globalThis.ASKGPT_DRIVER = (() => {
  const D = globalThis.ASKGPT_DOM;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeoutMs, label) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const v = fn();
      if (v) return v;
      await sleep(250);
    }
    throw new Error(`Timed out waiting for ${label} (see docs/chatgpt-dom.md)`);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  // Starts the upload and returns once ChatGPT shows the file; waitUploaded() waits for the rest.
  async function attach(file, composer) {
    const dt = new DataTransfer();
    dt.items.add(new File([base64ToBytes(file.base64)], file.name, { type: file.mime }));
    const input = D.fileInput();
    if (input) {
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const target = D.form() || composer;
      for (const type of ['dragenter', 'dragover', 'drop']) {
        target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      }
    }
    await waitFor(() => D.hasAttachment(file.name), 30000, 'the attachment chip');
  }

  async function waitUploaded() {
    // The send button stays enabled during upload; the chip's progress bar is the reliable signal.
    // The bar appears about 0.2 s after the chip, so first wait for the upload to start: checking for
    // "no bar" right away passed at once and sent mid-upload, and ChatGPT then shows neither the
    // file nor the message until the upload is done (about 10 s for a 2 MB paper).
    for (const t0 = Date.now(); Date.now() - t0 < 5000 && !D.isUploading() && !D.uploadFailed();) await sleep(100);
    await waitFor(() => !D.isUploading() || D.uploadFailed(), 180000, 'the upload to finish');
    if (D.uploadFailed()) throw new Error('ChatGPT failed to upload the file');
  }

  function insertText(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, el.value + text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    // A synthetic paste keeps line breaks in ProseMirror; insertText is the fallback.
    const before = el.innerText;
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    if (el.innerText === before) document.execCommand('insertText', false, text);
  }

  // job.send false: insert the quote and leave the caret after it for the user's question.
  // job.file: attached first (callers pass it only when the chat is new).
  async function run(job, hooks = {}) {
    const composer = await waitFor(D.composer, 20000, 'the composer');
    if (!job.send) {
      if (job.file) {
        await attach(job.file, composer);
        await waitUploaded();
      }
      if (hooks.focus) await hooks.focus();
      const sep = D.composerText(composer) ? '\n' : '';
      insertText(composer, sep + job.prompt);
      return;
    }
    await waitFor(() => !D.isGenerating(), 10 * 60 * 1000, 'the previous answer to finish');
    // ChatGPT restores unsent drafts across pages; never send our prompt merged with the user's draft.
    if (D.composerText(composer)) throw new Error('Not sent: the ChatGPT composer already has a draft');
    // The prompt goes in while the file uploads, so both show at once; sending waits for the upload.
    if (job.file) await attach(job.file, composer);
    insertText(composer, job.prompt);
    if (job.file) await waitUploaded();
    const btn = await waitFor(() => {
      const b = D.sendButton();
      return b && !b.disabled ? b : null;
    }, 180000, 'the send button');
    btn.click();
  }

  async function setTitle(title) {
    if (!D.openChatTitleMenu()) throw new Error('the chat title button was not found');
    const item = await waitFor(D.renameMenuItem, 5000, 'the Rename menu item');
    item.click();
    const input = await waitFor(D.renameInput, 5000, 'the rename input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    input.focus();
    setter.call(input, title);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    await waitFor(() => !D.renameInput() && D.chatTitle() === title, 5000, 'the new chat title');
  }

  // Names the open chat after the paper. ChatGPT names a new chat itself around its first answer and
  // that would overwrite ours, so wait for the answer and a settled title, and redo it if overwritten.
  // Only the chat open when renaming started is ever renamed: if the page moves to another chat
  // (client-side, so this script keeps running), stop instead of renaming that one.
  const chatIdNow = () => (/\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(document.location.pathname) || [])[1] || null;

  async function renameChat(title) {
    if (!title) return;
    const id = chatIdNow();
    if (!id) throw new Error('no saved chat is open');
    const same = () => chatIdNow() === id;
    await waitFor(() => !same() || !D.isGenerating(), 10 * 60 * 1000, 'the answer to finish');
    let last = null;
    let since = Date.now();
    for (const t0 = Date.now(); same() && Date.now() - t0 < 60000; await sleep(500)) {
      const now = D.chatTitle();
      if (now !== last) [last, since] = [now, Date.now()];
      else if (now && Date.now() - since > 4000) break;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!same()) return;
      if (D.chatTitle() !== title) await setTitle(title);
      await sleep(attempt === 0 ? 15000 : 30000);
      if (!same() || D.chatTitle() === title) return;
    }
  }

  return { run, renameChat };
})();
