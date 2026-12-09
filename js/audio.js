// Synthesized flight audio + electronic Total-Energy Audio Variometer + mechanical tow-release clunk.
export class Sound {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.muted = false;
    this.varioOn = true;       // audio variometer enabled by default in a sailplane (toggle with 'A')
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
  toggleVario() { this.varioOn = !this.varioOn; return this.varioOn; }
  update(params) { if (this.ready) this.node.port.postMessage({ ...params, varioOn: this.varioOn ? 1 : 0 }); }
  touch(strength) { if (this.ready) this.node.port.postMessage({ touch: strength }); }
  clunk(strength = 1) { if (this.ready) this.node.port.postMessage({ clunk: strength }); }
}
