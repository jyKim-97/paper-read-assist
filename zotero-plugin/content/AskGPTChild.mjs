// Runs in the ChatGPT panel's content process. Loads the shared page scripts into a sandbox that
// behaves like page script (no Xrays), so synthetic paste/file events reach ChatGPT's handlers.
const SCRIPTS = ['chatgpt-dom.js', 'chatgpt-driver.js'];

export class AskGPTChild extends JSWindowActorChild {
  _ensureSandbox() {
    if (!this._sandbox) {
      const win = this.contentWindow;
      this._sandbox = new Cu.Sandbox(win, {
        sandboxPrototype: win,
        wantXrays: false,
        sandboxName: 'askgpt',
      });
      for (const name of SCRIPTS) {
        Services.scriptloader.loadSubScript(`chrome://askgpt/content/${name}`, this._sandbox);
      }
    }
    return this._sandbox;
  }

  // Every panel page: keep IME composition events away from ChatGPT's React (typing freezes otherwise).
  handleEvent(event) {
    if (event.type !== 'DOMContentLoaded') return;
    try {
      Cu.evalInSandbox('ASKGPT_DOM.isolateComposition()', this._ensureSandbox());
    } catch (e) {
      console.error('askgpt: isolateComposition failed', e);
    }
  }

  async receiveMessage(message) {
    if (message.name !== 'eval') return null;
    const sandbox = this._ensureSandbox();
    Cu.waiveXrays(sandbox).__args = Cu.cloneInto(message.data.args, sandbox);
    const result = await Cu.evalInSandbox(message.data.expr, sandbox);
    return result == null ? null : String(result);
  }

  didDestroy() {
    if (this._sandbox) Cu.nukeSandbox(this._sandbox);
    this._sandbox = null;
  }
}
