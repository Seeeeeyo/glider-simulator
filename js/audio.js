// Synthesized flight audio + electronic Total-Energy Audio Variometer + mechanical tow-release clunk.
export class Sound {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.muted = false;
    this.varioMode = 'vario';  // 'vario' | 'stf' (Auto Speed-to-Fly) | 'off'
    this.varioOn = true;
    this.ready = false;
  }
  async start() {
    if (this.ctx) { this.ctx.resume(); return; }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule('js/engine-worklet.js');
      this.node = new AudioWorkletNode(this.ctx, 'flight-sound', { numberOfInputs: 0, outputChannelCount: [2] });
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;
      this.node.connect(this.gain).connect(this.ctx.destination);
      this.ready = true;
    } catch (err) { console.warn('audio unavailable', err); }
  }
  setLevel(v) { if (this.ready) this.gain.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.15); }
  toggleVario() {
    const order = { vario: 'stf', stf: 'off', off: 'vario' };
    this.varioMode = order[this.varioMode] || 'vario';
    this.varioOn = this.varioMode !== 'off';
    return this.varioMode;
  }
  update(params) {
    if (this.ready) {
      const allowVario = this.varioOn && !params.suppressVario;
      this.node.port.postMessage({ ...params, varioOn: allowVario ? 1 : 0, stfMode: this.varioMode === 'stf' ? 1 : 0 });
    }
  }
  touch(strength) { if (this.ready) this.node.port.postMessage({ touch: strength }); }
  clunk(strength = 1) { if (this.ready) this.node.port.postMessage({ clunk: strength }); }
}
