# Connecting Zotero to the ChatGPT web subscription

- Date: 2026-12-11
- Status: in effect
- Scope: all of paper-read-assist

## Decision
Read in the Zotero reader and use the ChatGPT subscription (the chatgpt.com web app) as is. The Zotero plugin queues jobs; a Chrome extension long-polls Zotero's built-in server (127.0.0.1:23119), picks them up and types, attaches and sends them in the chatgpt.com page. Paper chats are created inside a ChatGPT project (`papers` by default, configurable).

Addition (same day): a ChatGPT panel on the right of Zotero's main window (a built-in remote browser plus a window actor) receives jobs whenever it is open. The user handles login and bot checks and resizes the panel, which removes switching to a Chrome tab. The Chrome path stays as the fallback when the panel is closed, and both paths share the page code (`chatgpt-dom.js`, `chatgpt-driver.js`).

Addition (2026-12-14): paper ↔ chat links live in `askgpt/chats.json` in the Zotero data directory. Link attachments are visible but Zotero sync would spread them to everyone sharing a group library, and a preference (`prefs.js`) grows with every paper, so both were rejected. The tooltip's link status and the right-click "Unlink chat" item make the links visible instead.

Addition (2026-12-14): the plugin is published from a public GitHub repository; `updates.json` on `main` points at the xpi of the latest GitHub release, so Zotero's "Check for Updates" works. Zotero rejects update manifests over plain HTTP by default, so serving them from Zotero's local server would have required turning that check off.

## Reasons and consequences
- An API key costs extra and does not reuse the existing ChatGPT conversation flow.
- `?q=` URLs start a new chat every time and cannot attach files. macOS keyboard automation steals focus and cannot tell whether an upload finished or an answer is still running.
- Native messaging or a separate local server adds things to install. Reusing Zotero's server means installing only the plugin and the extension.
- Cost: selectors need fixing when chatgpt.com changes ([chatgpt-dom.md](../chatgpt-dom.md)). For the Chrome path the chatgpt.com tab must be open and visible.
- The extension targets Chrome but also runs in other Chromium browsers (Edge, Brave, Arc).

## Related
- [README](../../README.md)
