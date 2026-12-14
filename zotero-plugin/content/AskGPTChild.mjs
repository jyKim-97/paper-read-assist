// Runs in the ChatGPT panel's content process. Loads the shared page scripts into a sandbox that
// behaves like page script (no Xrays), so synthetic paste/file events reach ChatGPT's handlers.
const SCRIPTS = ['chatgpt-dom.js', 'chatgpt-driver.js'];

export class AskGPTChild extends JSWindowActorChild {
  async receiveMessage(message) {
    if (message.name !== 'eval') return null;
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
    Cu.waiveXrays(this._sandbox).__args = Cu.cloneInto(message.data.args, this._sandbox);
    const result = await Cu.evalInSandbox(message.data.expr, this._sandbox);
    return result == null ? null : String(result);
  }

  didDestroy() {
    if (this._sandbox) Cu.nukeSandbox(this._sandbox);
    this._sandbox = null;
  }
}
