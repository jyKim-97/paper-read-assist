// Zotero → Tools → Developer → Run JavaScript, "Run as async function". Keep Zotero in front while it runs
// (IME input only reaches the focused window).
// Measures whether typing in the ChatGPT panel freezes, by typing through Gecko's IME path
// (nsITextInputProcessor, the same composition events a real Korean IME produces):
//   A. Korean into ChatGPT's composer   B. English into ChatGPT's composer
//   C. Korean into a plain textarea in Zotero (the candidate fix)
// Nothing is sent: the composer is cleared afterwards and the textarea removed.
const KO = '이 논문에서 제안한 방법이 기존 방법과 어떻게 다른지 그리고 실험 결과가 무엇을 보여주는지 설명해 주세요 ';
const EN = 'How does the proposed method differ from previous work and what do the experiments show ';
const STEP_MS = 110; // about 9 keystrokes per second

const win = Zotero.getMainWindow();
const doc = win.document;
const browser = doc.getElementById('askgpt-browser');
const pane = doc.getElementById('askgpt-pane');
if (!browser || !pane || pane.collapsed) return 'Open the ChatGPT panel on a chat first.';
const pageEval = (expr) => browser.browsingContext.currentWindowGlobal.getActor('AskGPT').sendQuery('eval', { expr, args: null });
const sleep = (ms) => new Promise((r) => win.setTimeout(r, ms));

// Freeze monitors: gaps over 200 ms in the page's and in Zotero's event loop.
const pageMonitor = (ms) => pageEval(`(async () => { const out = []; const t0 = performance.now(); let last = t0;
  while (performance.now() - t0 < ${ms}) { await new Promise((r) => setTimeout(r, 50)); const n = performance.now();
    if (n - last > 200) out.push(Math.round(n - last)); last = n; }
  return JSON.stringify(out); })()`).then(JSON.parse);
const zoteroMonitor = async (ms) => {
  const out = []; const t0 = Date.now(); let last = t0;
  while (Date.now() - t0 < ms) { await sleep(50); const n = Date.now(); if (n - last > 200) out.push(n - last); last = n; }
  return out;
};

// Hangul syllable → the strings a Korean IME shows while it is typed (ㅇ → 아 → 안).
const LEADS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const steps = (ch) => {
  const c = ch.charCodeAt(0) - 0xac00;
  if (c < 0 || c > 11171) return null;
  const lead = Math.floor(c / 588); const vowel = Math.floor((c % 588) / 28); const tail = c % 28;
  const cv = String.fromCharCode(0xac00 + lead * 588 + vowel * 28);
  return tail ? [LEADS[lead], cv, ch] : [LEADS[lead], cv];
};

const tip = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
if (!tip.beginInputTransactionForTests(win)) return 'Could not start the input transaction.';
const compose = (s) => {
  tip.setPendingCompositionString(s);
  tip.appendClauseToPendingComposition(s.length, tip.ATTR_RAW_CLAUSE);
  tip.flushPendingComposition();
};
const typeKorean = async (text) => {
  for (const ch of text) {
    const parts = steps(ch);
    if (!parts) { tip.commitCompositionWith(ch); await sleep(STEP_MS); continue; }
    for (const p of parts) { compose(p); await sleep(STEP_MS); }
    if (tip.hasComposition) tip.commitComposition();
  }
};
const typeEnglish = async (text) => {
  for (const ch of text) {
    const ev = new win.KeyboardEvent('', { key: ch });
    tip.keydown(ev); tip.keyup(ev);
    await sleep(STEP_MS);
  }
};

const focusComposer = async () => {
  browser.focus();
  await pageEval('(() => { const c = ASKGPT_DOM.composer(); c && c.focus(); return ""; })()');
  await sleep(300);
};
const composerLength = () => pageEval('(() => { const c = ASKGPT_DOM.composer(); return String(c ? ASKGPT_DOM.composerText(c).length : -1); })()');
const clearComposer = () => pageEval(`(() => { const c = ASKGPT_DOM.composer(); if (!c) return "";
  c.focus(); document.execCommand('selectAll'); document.execCommand('delete'); return ""; })()`);

const summary = (gaps) => `${gaps.length} freezes, longest ${gaps.length ? Math.max(...gaps) : 0} ms, total ${gaps.reduce((a, b) => a + b, 0)} ms`;
const run = async (label, type, text, prepare) => {
  await prepare();
  const ms = [...text].length * STEP_MS * 3 + 2000;
  const page = pageMonitor(ms); const zot = zoteroMonitor(ms);
  await type(text);
  const [p, z] = await Promise.all([page, zot]);
  return `${label}\n  ChatGPT page: ${summary(p)} ${JSON.stringify(p)}\n  Zotero: ${summary(z)} ${JSON.stringify(z)}`;
};

const lines = [];
try {
  lines.push(await run('A. Korean → ChatGPT composer', typeKorean, KO, focusComposer));
  lines.push(`  composer length after A: ${await composerLength()}`);
  await clearComposer();
  lines.push(await run('B. English → ChatGPT composer', typeEnglish, EN, focusComposer));
  lines.push(`  composer length after B: ${await composerLength()}`);
  await clearComposer();
  const box = doc.createElementNS('http://www.w3.org/1999/xhtml', 'textarea');
  box.id = 'askgpt-test-input';
  box.style.cssText = 'height: 60px; margin: 4px;';
  pane.append(box);
  lines.push(await run('C. Korean → textarea in Zotero', typeKorean, KO, async () => { box.focus(); await sleep(300); }));
  lines.push(`  textarea length after C: ${box.value.length}`);
  box.remove();
} finally {
  try { if (tip.hasComposition) tip.commitComposition(); } catch {}
  await clearComposer().catch(() => {});
}
const result = lines.join('\n');
await IOUtils.writeUTF8(PathUtils.join(Zotero.DataDirectory.dir, 'askgpt', 'ime-test.txt'), result);
return result;
