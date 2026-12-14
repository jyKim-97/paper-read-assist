# What the code relies on in the ChatGPT page

The Chrome extension and the Zotero panel find elements in the chatgpt.com page to type, attach and send. When ChatGPT changes its page this breaks, so the dependencies and the fix procedure are collected here. Every selector lives in one file: [`chrome-extension/chatgpt-dom.js`](../chrome-extension/chatgpt-dom.js).

## Current selectors

- Last checked: 2026-12-11 in Chrome with the Korean UI; sidebar on 2026-12-14. See "Verification log" below.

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
| Project | sidebar rows with `data-app-action-sidebar-project-label` (name) and `data-app-action-sidebar-project-id` (`g-p-…`). A new chat in it is `https://chatgpt.com/g/<id>/project` | ✅ | "Could not find the ChatGPT project" |

## Assumptions about behavior

- **Upload finished**: the send button stays **enabled** during an upload, so completion is judged by the progress bar disappearing.
- **Drafts**: ChatGPT restores unsent drafts across pages (project pages included). Before an automatic send, a composer with text in it is left alone and Zotero is notified, so a draft of yours is never sent merged with the prompt.
- **Finding the project**: a project given by name is found in the sidebar rows. A collapsed sidebar is opened briefly and closed again. The URL found is remembered in the Zotero preference `extensions.askgpt.projectUrls`, so the sidebar is not needed again. If it still cannot be found, set the project URL directly (see the README).
- **Locale**: some checks (send, stop, upload failure) look at Korean or English text. For another UI language, add its wording in `chatgpt-dom.js`.
- Sending is decided per job: "Ask GPT" only inserts the quote and leaves the caret after it; only "GPT summary" sends by itself.

## Fixing it

1. On chatgpt.com, right-click the element → Inspect.
2. Pick attributes that tend to last: `id`, `data-*`, `aria-label`, `type`. Avoid generated class names and generated ids such as `_r_10_`.
3. In the DevTools console, check that `document.querySelector('<new selector>')` matches exactly the element you want.
4. Put it first in the matching list in `chatgpt-dom.js`.
5. Reload the extension in `chrome://extensions` and reload the chatgpt.com tab; for the Zotero panel, release a new plugin version.
6. Update the table and dates in this file.

## Verification log

- 2026-12-11: checked with Claude in Chrome in the maintainer's Chrome.
  - Composer paste: tried on the home page, then undone to restore the existing draft.
  - Attachments: test PDFs (a small one, a valid 2.4 MB one, a corrupt 4 MB one) attached in a temporary chat. The progress bar disappeared after about a second; the corrupt PDF showed "업로드 실패" (upload failed). All test files were removed and **nothing was sent**.
  - Project: the `papers` project page has a composer and a file input.
  - Quote insertion: two trailing newlines leave the caret on a new line after a blank line, and a second quote is appended (temporary chat; test text removed).
  - Unverified: what happens after clicking send; the in-progress indicator (stop button).
- 2026-12-14: checked in the Claude app's built-in browser (logged out) at 600 px width.
  - Collapsed sidebar: "Open sidebar" opens it; "Close sidebar" (the backdrop) closes it once it has fully opened. Clicking while it was still sliding in did not close it.
  - `findProjectUrl`: returns `null` and closes the sidebar when no project row exists; with a fake project row it returns the URL and closes the sidebar. The real project list when logged in and the Korean labels are unverified.
