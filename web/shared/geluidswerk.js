// Draait los van het scherm (AudioWorklet): geeft het geluid van de microfoon in stukjes door aan web/shared/geluid.js.
class Doorgeven extends AudioWorkletProcessor {
  constructor() { super(); this.stuk = new Float32Array(2048); this.n = 0; }
  process([bron]) {
    const k = bron[0]; if (!k) return true;
    for (let i = 0; i < k.length; i++) { this.stuk[this.n++] = k[i]; if (this.n === this.stuk.length) { this.port.postMessage(this.stuk.slice(0)); this.n = 0; } }
    return true;
  }
}
registerProcessor("doorgeven", Doorgeven);
