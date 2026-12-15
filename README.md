# paper-read-assist

Ask ChatGPT about the paper you are reading in Zotero, using your ChatGPT subscription on chatgpt.com (no API key). Select text in the Zotero reader and it is quoted into ChatGPT, or summarize the whole paper with one click. ChatGPT runs either in a **panel on the right side of Zotero** or in a **Chrome tab**.

## Layout

| Path | Role |
|---|---|
| `zotero-plugin/` | Zotero 10 plugin: "Ask GPT" in the selection popup, summary and panel buttons in the reader toolbar, the ChatGPT side panel |
| `chrome-extension/` | Chrome extension: picks up jobs from Zotero and types, attaches and sends them in a chatgpt.com tab |
| `chrome-extension/chatgpt-dom.js`, `chatgpt-driver.js` | Everything that touches the ChatGPT page. Shared by the Chrome extension and the Zotero panel (copied into the plugin at build time) |
| `Makefile`, `scripts/release.sh` | Build (`make xpi`) and release (`make release VERSION=x.y.z`) |
| `updates.json` | Read by Zotero's "Check for Updates". Rewritten by each release |
| `docs/chatgpt-dom.md` | What the code relies on in the ChatGPT page, and how to fix it when ChatGPT changes |
| `docs/decisions/` | Design decisions |

```
Panel open:    Zotero reader ──▶ ChatGPT panel in Zotero (built-in browser)
Panel closed:  Zotero reader ──(queue)──▶ Zotero local server 127.0.0.1:23119/askgpt ◀──long poll── Chrome extension ──▶ chatgpt.com tab
```

## Install

1. **Get the Zotero plugin**: download `ask-gpt.xpi` from [Releases](https://github.com/jyKim-97/paper-read-assist/releases/latest), or build it with `make xpi` (→ `dist/ask-gpt.xpi`).
2. **Install it in Zotero**: Tools → Plugins → gear icon → "Install Plugin From File…" → `ask-gpt.xpi`.
3. **Chrome extension** (only if you use Chrome): clone this repository, open `chrome://extensions`, turn on "Developer mode", click "Load unpacked" and pick the `chrome-extension/` folder.
4. Open chatgpt.com and log in. Reload it if it was already open.

### Updates

- **Zotero plugin**: Tools → Plugins → gear icon → "Check for Updates". Zotero also checks once a day by itself. If the panel misbehaves after an update, restart Zotero (the panel's page-side module is cached).
- **Chrome extension**: `git pull`, then reload the extension in `chrome://extensions` and reload the chatgpt.com tab.
- **Publishing a version** (maintainers): commit your changes, then run `make release VERSION=x.y.z`. It bumps both manifests, uploads the xpi as a GitHub release and then points `updates.json` at it. Needs a logged-in `gh`.

## Usage

- **Zotero panel**: the speech-bubble button in the reader toolbar shows or hides the panel. Log in to ChatGPT inside the panel once (it does not share Chrome's login). Drag the divider to resize; the width and open state are remembered. While the panel is open, every job goes to it.
- **Chrome**: while the panel is closed, jobs go to Chrome. Keep the Zotero and Chrome windows side by side; the chatgpt.com tab must be **visible** to pick up jobs.

- **GPT summary** (document button in the reader toolbar): opens the ChatGPT chat linked to this paper. Without one, or with **Shift+click**, it opens a new chat in the `papers` project, attaches the paper and asks for a summary. **Right-click** for "Open linked chat / Summarize again / Link the chat open in ChatGPT to this paper / Unlink chat" and the summary language; hover to see whether a chat is linked.
- **Ask GPT** (select text → popup button): quotes the selection in the ChatGPT composer **without sending it**. Focus moves to ChatGPT with the caret below the quote, so type your question and press Enter yourself. Pressing it again appends another quote. It goes to the chat linked to this paper; without one it opens a new chat in the `papers` project and **attaches the paper first**.
- For general questions, just type in ChatGPT.

What lands in the composer:
```
[Paper: <title> · p.<page>]
> <selected text>

(type your question here)
```

"GPT summary" waits until ChatGPT has finished answering before it sends, and does not send if the composer already holds a draft of yours. Failures show up as Zotero notifications. The prompt can be edited in the settings (below).

### Settings

Zotero → Settings → **Ask GPT**:

| Setting | Default | Meaning |
|---|---|---|
| Summary language | 한국어 (Korean) | Which summary prompt is used: Korean or English. Also in the summary button's right-click menu |
| ChatGPT project | `papers` | Project for paper chats: its sidebar name (case-insensitive), its URL (`https://chatgpt.com/g/g-p-…/project`), or empty for plain new chats |

| Summary prompts | see below | One prompt per language, sent with the attached paper. `{title}` becomes the paper title. "Reset" restores the default |

Default prompts: the Korean one asks for a Korean summary that keeps technical terms in English; both ask for 1) research question and motivation, 2) method, 3) key results, 4) limitations and open questions, each with the section, figure or table and page it comes from.

A project given by name is looked up once in the ChatGPT sidebar (a collapsed sidebar is opened briefly) and its URL is remembered in `extensions.askgpt.projectUrls`. Clear that value if you delete the project and recreate one with the same name.

### Typing Korean in the panel

ChatGPT re-renders the whole conversation on every IME composition event, which under Gecko (the engine Zotero runs on) froze typing in the panel for 0.2–3 s at a time; Chrome was not affected. The panel keeps composition events inside the editor, so they no longer reach ChatGPT's React code. Details and measurements: [docs/chatgpt-dom.md](docs/chatgpt-dom.md). The ↻ button above the panel reloads the page.

### Paper ↔ chat links

- When a new chat is created (the summary is sent, or you send your question under a quote), its URL is linked to the paper and, once ChatGPT has answered, the chat is **renamed** `<first author> <year> · <short title>` (e.g. `Wiedemer 2023 · Provable Compositional Generalization…`). The short title is Zotero's *Short Title* field, else the title before a colon, cut to about 40 characters.
- To link a chat yourself (for example an older summary), open it in ChatGPT and choose "Link the chat open in ChatGPT to this paper" from the summary button's right-click menu. It is renamed too.
- Links are stored in `<Zotero data directory>/askgpt/chats.json` (usually `~/Zotero/askgpt/chats.json`). The file stays on this computer and is **not synced by Zotero**, so people sharing a group library never see your chats.
- A link is never dropped automatically. If the linked chat does not open (for example it was deleted in ChatGPT), Ask GPT reports it; unlink it from the right-click menu, or open the right chat and link it.

## Limitations

- Changes to chatgpt.com can break it → [docs/chatgpt-dom.md](docs/chatgpt-dom.md).
- The Zotero panel is Zotero's built-in browser, so ChatGPT's bot checks and login popups may behave differently than in Chrome.
- With several visible chatgpt.com tabs, which one takes a job is undefined. Use one tab.
- Closing the tab while a job runs loses that job.
- If you open a new chat and then move to another existing chat before sending, that chat may get linked to the paper. Unlink it from the right-click menu.
- Renaming only ever touches the chat it started on; if you move to another chat while it waits for the answer, that chat is left alone and the new one keeps ChatGPT's name.
- This automates the ChatGPT web page on your behalf, which is a gray area under OpenAI's terms. It only types what you trigger, in your own session.

## Status

- 2026-12-15: "GPT summary" sent the request before the PDF upload had started, so ChatGPT showed neither the file nor the request for about 10 s. The driver now waits for the upload to start and finish before sending, and puts the prompt in while the file uploads (v0.6.9).
- 2026-12-15: Typing Korean in the Zotero panel froze for 0.2–3 s at a time. Cause, measured in Zotero: each IME composition event made ChatGPT re-render the whole thread (markdown and KaTeX) synchronously, which is slow under Gecko. Fixed by keeping composition events inside the editor (v0.6.8). The automatic panel reload added in v0.6.7 did not help and was removed; the ↻ button stays.
- 2026-12-15: Fixed new chats being linked by a temporary id: right after the first message ChatGPT shows `/c/local-chatgpt:<uuid>` for about half a second before the real id, and that path was saved; the next Ask GPT could not open it, dropped the link and started another chat. Only real chat ids are linked now, links are never dropped automatically, renaming stops if the page moves to another chat (it had renamed an unrelated chat), and chats are named `<author> <year> · <short title>`.
- 2026-12-14: New paper chats are renamed to the paper's title; "Link the chat open in ChatGPT to this paper" menu item; linked chats are loaded through their `g-p-<hex>` URL and retried once, because the `-<name>` form once landed on the project page (v0.6.5). Renaming was checked in Chrome on a wide window; in the narrow Zotero panel it is unverified.
- 2026-12-14: Fixed Ask GPT opening a new chat although the paper had a linked chat: ChatGPT writes a project chat's path in more than one form (`g-p-<hex>` or `g-p-<hex>-<name>`), which looked like a deleted chat. Chats are now compared by their `/c/<id>` (v0.6.4).
- 2026-12-14: Separate Korean and English summary prompts, editable in the settings pane; the Korean one keeps technical terms in English (v0.6.3). Not yet tried in Zotero.
- 2026-12-14: "Ask GPT" pane in Zotero Settings (summary language, default Korean; ChatGPT project) and a language choice in the summary right-click menu (v0.6.2). The pane was not opened in Zotero before release.
- 2026-12-14: Repository and UI switched to English; panel button is a speech bubble; summary language is a setting (v0.6.1).
- 2026-12-14: Public repository and `make release` (from v0.6.0 Zotero updates through "Check for Updates"). Ask GPT attaches the paper when it opens a new chat; attaching was checked only in a mock environment.
- 2026-12-14: Fixed "project not found" when a narrow panel collapses the ChatGPT sidebar (v0.5.3): the sidebar is opened briefly and the project URL is remembered. Fixed toolbar buttons stacking on two lines (v0.5.2). Sidebar handling was checked only on a logged-out page.
- 2026-12-14: Zotero panel confirmed working by the user. Icon toolbar buttons; phase 2 (per-paper chat links, local JSON storage, right-click menu). Linking was checked only in a mock environment.
- 2026-12-11: "Ask GPT" merged into one button that quotes without sending. Zotero side panel added.
- 2026-12-11: Phase 1 (quote selection, summary with the paper attached, `papers` project). Zotero 10.0.9 APIs were checked in the app's own code; chatgpt.com selectors were checked in Chrome. Clicking send and detecting a running answer are unverified ([docs/chatgpt-dom.md](docs/chatgpt-dom.md)).
