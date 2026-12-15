# What the code relies on in the ChatGPT page

The Chrome extension and the Zotero panel find elements in the chatgpt.com page to type, attach and send. When ChatGPT changes its page this breaks, so the dependencies and the fix procedure are collected here. Every selector lives in one file: [`chrome-extension/chatgpt-dom.js`](../chrome-extension/chatgpt-dom.js).

## Current selectors

- Last checked: 2026-12-11 in Chrome with the Korean UI; sidebar and chat rename on 2026-12-14. See "Verification log" below.

| Element | Selectors (tried in order) | Checked | Symptom when broken |
|---|---|---|---|
| Composer form | `form[data-chatgpt-composer]` | ✅ | Attachment check or send button lookup fails |
| Composer | `div.ProseMirror[contenteditable="true"]` (`#prompt-textarea` no longer exists; kept as a fallback) | ✅ | "Timed out waiting for the composer" |
| Typing | a `paste` event on the composer; keeps line breaks | ✅ | Text missing or merged onto one line |
| Send button | `button[type="submit"]` inside the form (aria-label "보내기"/"Send", no `data-testid`), excluding the stop button | ✅ (clicking unverified) | "Timed out waiting for the send button" |
| Answer in progress | `button[data-testid="stop-button"]`, or a form button whose aria-label contains "중지"/"Stop" | ❌ unverified (needs a real send) | A new prompt cuts into a running answer |
| File input | `input[type="file"]:not([accept^="image"])` (aria-label "파일 첨부"). Three image-only inputs also exist | ✅ | "Timed out waiting for the attachment chip" |
| Attachment chip | the file name appears in the form text | ✅ | Attachment check fails |
| Upload in progress | `[role="progressbar"]` inside the form; disappears when done | ✅ | Sending before the upload finishes |
| Upload failed | `[role="alert"]` containing "업로드 실패"/"Upload failed"; the send button is disabled | ✅ | Failure reported late |
| Sidebar open/close | A narrow window collapses the sidebar. Open: `button[aria-label="Open sidebar"]`; close: `button[aria-label="Close sidebar"]` (a backdrop covering the page while open). Closing only works after the sidebar has finished sliding in | ✅ English, logged out / Korean labels "사이드바 열기·닫기" are guesses | Project not found while the sidebar is collapsed |
| Chat title menu | `button[data-chat-title-menu]` above the conversation, showing the chat's name. A Radix menu: opens on `pointerdown`, not `click` | ✅ (wide window; narrow panel unverified) | Chats keep ChatGPT's own name (rename is logged, not reported) |
| Rename item | a `[role="menu"] [role="menuitem"]` whose text starts with "이름 변경"/"Rename" (other items: 고정, 잠금, 공유, 보관, 삭제, 프로젝트 열기, 프로젝트로 이동, papers에서 제거) | ✅ Korean; English label is a guess | Same |
| Rename input | `input[data-inline-rename-input]` (aria-label "채팅 제목") replaces the title, focused, holding the old name. Setting its value and pressing Enter saves; the name survives a reload | ✅ | Same |
| Chat URL forms | A project chat is `/g/g-p-<hex>/c/<id>`; once open, the address bar shows `/g/g-p-<hex>-<name>/c/<id>`. Loading the `-<name>` form directly once landed on the project page instead of the chat (not reproduced on a second try) | ✅ | A linked chat taken for deleted, so Ask GPT opens a new chat |
| New chat id | Sending the first message from the project page moves to `/c/local-chatgpt:<uuid>` (client-only, cannot be loaded) and about 0.6 s later to the server id `/c/<uuid>` (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`). Only the latter is linked (`PANEL_CHAT_PATH`, `CHAT_PATH`) | ✅ Zotero panel, 2026-12-15 |
| Project | sidebar rows with `data-app-action-sidebar-project-label` (name) and `data-app-action-sidebar-project-id` (`g-p-…`). A new chat in it is `https://chatgpt.com/g/<id>/project` | ✅ | "Could not find the ChatGPT project" |

## Assumptions about behavior

- **Upload finished**: the send button stays **enabled** during an upload, so completion is judged by the progress bar disappearing. The bar appears about 0.2–0.3 s after the file chip, so the driver first waits (up to 5 s) for it to appear. Sending earlier makes ChatGPT clear the composer and show neither the file nor the message until the upload ends (about 9–12 s for a 2 MB PDF, the same in Chrome). The prompt is inserted while the file uploads.
- **Drafts**: ChatGPT restores unsent drafts across pages (project pages included). Before an automatic send, a composer with text in it is left alone and Zotero is notified, so a draft of yours is never sent merged with the prompt.
- **Finding the project**: a project given by name is found in the sidebar rows. A collapsed sidebar is opened briefly and closed again. The URL found is remembered in the Zotero preference `extensions.askgpt.projectUrls`, so the sidebar is not needed again. If it still cannot be found, set the project URL directly (see the README).
- **Locale**: some checks (send, stop, upload failure) look at Korean or English text. For another UI language, add its wording in `chatgpt-dom.js`.
- **Chat URLs**: links are stored in the `g-p-<hex>` form; only a real `/c/<uuid>` counts as a chat, and chats are compared by that id. A linked chat that does not open after two loads is reported, never unlinked. In the Zotero panel the document keeps `isLoadingDocument` true for 10 s or more, so the panel waits for the chat id in the address, not for loading to end.
- **Renaming**: ChatGPT names a new chat itself around its first answer. The rename waits until no answer is running and the title has not changed for 4 s, renames, and checks again after 15 s and 30 s, renaming again if ChatGPT overwrote it (up to 3 times). It depends on the answer-in-progress selector, which is still unverified. It stops as soon as the page shows a different chat id, so a client-side move to another chat cannot rename that chat.
- **IME composition (Zotero panel only)**: every composition event (about two per Hangul syllable) that bubbles to ChatGPT's React root makes React re-render the whole thread synchronously, re-parsing each answer's markdown and KaTeX. Under Gecko that froze typing for 0.2–0.5 s right after Zotero started and 1–3 s after hours. `ASKGPT_DOM.isolateComposition()` stops `compositionstart/update/end` on the focused ProseMirror editor, after ProseMirror's own listeners; IME input still works because ProseMirror and the browser handle it there. If ChatGPT ever needs those events at its React root (for example the composer misbehaves while typing Korean in the panel), this is the first thing to check. `scripts/ime-jank-test.js` measures it.
- Sending is decided per job: "Ask GPT" only inserts the quote and leaves the caret after it; only "GPT summary" sends by itself.

## Fixing it

If the chat title menu changes (renaming stops; the Zotero debug output shows `[askgpt] panel: rename failed: …` naming the step):

1. Open any chat, click its name above the conversation and inspect the button: update `chatTitleButton`.
2. Open the menu and inspect the rename item: update `RENAME_TEXT` (its label) or `menuItem` (its role). If the menu no longer opens on `pointerdown`, change `openChatTitleMenu`.
3. Choose rename and inspect the input that appears: update `renameInput`. If Enter no longer saves, look for a save button and click it in `setTitle` (`chatgpt-driver.js`).
4. If the title menu is gone, the sidebar row's "…" menu is the fallback: the row is `nav a[data-interactive-row-link]` with the chat's `href`.

For other elements:

1. On chatgpt.com, right-click the element → Inspect.
2. Pick attributes that tend to last: `id`, `data-*`, `aria-label`, `type`. Avoid generated class names and generated ids such as `_r_10_`.
3. In the DevTools console, check that `document.querySelector('<new selector>')` matches exactly the element you want.
4. Put it first in the matching list in `chatgpt-dom.js`.
5. Reload the extension in `chrome://extensions` and reload the chatgpt.com tab; for the Zotero panel, release a new plugin version.
6. Update the table and dates in this file.

## Verification log

- 2026-12-15 (Zotero 10.0.10 panel): summary flow timed with the real driver and the send click replaced by a recorder. Before: the send click came 0.1 s after attaching, before the progress bar (0.3 s). After: file chip and prompt at 0.1 s, bar at 0.3 s, send right after the bar disappears (9–12 s). The project page itself was usable 1.6–2 s after leaving any linked chat. The same PDF uploaded in Chrome took 8.3 s.

- 2026-12-15 (Zotero 10.0.10 panel, logged in, Zotero in front, a short chat with math): typed a Korean sentence through Gecko's IME path (`nsITextInputProcessor`, jamo by jamo) and timed event-loop gaps over 200 ms in the page.
  - Without the fix: 4–11 freezes per sentence (0.2–0.5 s each). A profile put the time in React's synchronous re-render (react-markdown, remark/rehype, rehype-katex) scheduled from the composition events. English typing: no freezes. The same Korean typing into a plain Zotero textarea: no freezes.
  - With `isolateComposition`: no freezes in 3 rounds of 176 characters, and the composer text matched what was typed exactly.
  - Twenty panel navigations with the plugin's eval in between left no leaked windows (memory reporter), so the page loads and the sandbox are not a leak.
  - Unverified: pressing Enter right after Korean input sends normally (ChatGPT's Enter handler reads `nativeEvent.isComposing`, which this does not touch).

- 2026-12-15 (Zotero 10 panel, logged in): sampled `browser.currentURI` every 50 ms while sending a first message from the project page: `/g/<p>/project` → `/c/local-chatgpt:<uuid>` (3.2 s) → `/c/<uuid>` (3.8 s). Loading a linked chat: the address stays on `/c/<id>` (switching between the `g-p-<hex>` and `-<name>` forms) while `isLoadingDocument` stays true past 10 s.

- 2026-12-11: checked with Claude in Chrome in the maintainer's Chrome.
  - Composer paste: tried on the home page, then undone to restore the existing draft.
  - Attachments: test PDFs (a small one, a valid 2.4 MB one, a corrupt 4 MB one) attached in a temporary chat. The progress bar disappeared after about a second; the corrupt PDF showed "업로드 실패" (upload failed). All test files were removed and **nothing was sent**.
  - Project: the `papers` project page has a composer and a file input.
  - Quote insertion: two trailing newlines leave the caret on a new line after a blank line, and a second quote is appended (temporary chat; test text removed).
  - Unverified: what happens after clicking send; the in-progress indicator (stop button).
- 2026-12-14: checked in the Claude app's built-in browser (logged out) at 600 px width.
  - Collapsed sidebar: "Open sidebar" opens it; "Close sidebar" (the backdrop) closes it once it has fully opened. Clicking while it was still sliding in did not close it.
  - `findProjectUrl`: returns `null` and closes the sidebar when no project row exists; with a fake project row it returns the URL and closes the sidebar. The real project list when logged in and the Korean labels are unverified.
- 2026-12-14: checked with Claude in Chrome in the maintainer's Chrome (logged in, wide window), on the chat linked to a paper.
  - Loading the chat's `g-p-<hex>-papers/c/<id>` URL landed on the project page once; the `g-p-<hex>/c/<id>` form opened the chat, and a second try of the first form also did.
  - Chat title menu → "이름 변경" → `input[data-inline-rename-input]` → Enter renamed the chat; the new name survived a reload. `renameChat` from `chatgpt-driver.js`, injected into the page, renamed it in about 20 s. The original name was restored afterwards.
