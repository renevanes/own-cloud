// Wat PDF.js verwacht en een oudere browser of Android-webweergave nog niet heeft (getest met Chrome 113). Bestaat het al, dan verandert er niets.
const erbij = (doel, naam, value) => { if (doel && !(naam in doel)) Object.defineProperty(doel, naam, { value, writable: true, configurable: true }); };

erbij(Promise, "withResolvers", function () { let resolve, reject; const promise = new this((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; });
erbij(Promise, "try", function (fn, ...args) { return new this((r) => r(fn(...args))); });
erbij(ArrayBuffer.prototype, "transferToFixedLength", function (length = this.byteLength) { const to = new Uint8Array(length); to.set(new Uint8Array(this, 0, Math.min(length, this.byteLength))); return to.buffer; });
for (const soort of [Response, Blob]) erbij(soort.prototype, "bytes", async function () { return new Uint8Array(await this.arrayBuffer()); });
erbij(AbortSignal, "any", (signals) => {
  const samen = new AbortController();
  for (const s of signals) { if (s.aborted) { samen.abort(s.reason); break; } s.addEventListener("abort", () => samen.abort(s.reason), { once: true, signal: samen.signal }); }
  return samen.signal;
});
