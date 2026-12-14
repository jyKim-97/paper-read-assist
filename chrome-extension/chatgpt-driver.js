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
    // The send button stays enabled during upload; the chip's progress bar is the reliable signal.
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
      if (job.file) await attach(job.file, composer);
      if (hooks.focus) await hooks.focus();
      const sep = D.composerText(composer) ? '\n' : '';
      insertText(composer, sep + job.prompt);
      return;
    }
    await waitFor(() => !D.isGenerating(), 10 * 60 * 1000, 'the previous answer to finish');
    // ChatGPT restores unsent drafts across pages; never send our prompt merged with the user's draft.
    if (D.composerText(composer)) throw new Error('Not sent: the ChatGPT composer already has a draft');
    if (job.file) await attach(job.file, composer);
    insertText(composer, job.prompt);
    const btn = await waitFor(() => {
      const b = D.sendButton();
      return b && !b.disabled ? b : null;
    }, 180000, 'the send button');
    btn.click();
  }

  return { run };
})();
