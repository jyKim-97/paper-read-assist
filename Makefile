# Builds the Zotero plugin. The ChatGPT page scripts live in chrome-extension/ and are copied in,
# so both clients share one copy.
BUILD := build/zotero-plugin

.PHONY: xpi release
xpi:
	rm -rf $(BUILD) && mkdir -p $(BUILD)/content dist
	cp zotero-plugin/manifest.json zotero-plugin/bootstrap.js zotero-plugin/panel.js zotero-plugin/prefs.xhtml $(BUILD)/
	cp zotero-plugin/content/AskGPTChild.mjs chrome-extension/chatgpt-dom.js chrome-extension/chatgpt-driver.js $(BUILD)/content/
	rm -f dist/ask-gpt.xpi && cd $(BUILD) && zip -qr ../../dist/ask-gpt.xpi .

# Publishes VERSION as a GitHub release and updates updates.json (see scripts/release.sh).
release:
	scripts/release.sh $(VERSION)
