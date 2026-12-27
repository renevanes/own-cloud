/** De brug met de app: de toestelsleutel achter de vingerafdruk. */

// Zie BROKER.md: window.EigenNative.dienstKey(origin) en .dienstSign(challenge, origin).
// Antwoord: direct een tekst, een Promise, of later window.eigenDienstKey(waarde, fout) / window.eigenDienstSigned(waarde, fout).

export const NATIVE = window.EigenNative ?? null;
export const hasBridge = () => !!(NATIVE && typeof NATIVE.dienstKey === "function" && typeof NATIVE.dienstSign === "function");
function nativeCall(fn, callback, args) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (value, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      delete window[callback];
      if (error || !value) reject(new Error(error || "Afgebroken")); else resolve(String(value));
    };
    const timer = setTimeout(() => finish(null, "De app gaf geen antwoord"), 120_000);
    window[callback] = (value, error) => finish(value, error);
    try {
      const r = NATIVE[fn](...args);
      if (r && typeof r.then === "function") r.then((v) => finish(v, null), (e) => finish(null, e?.message ?? String(e)));
      else if (typeof r === "string" && r) finish(r, null);
    } catch (e) { finish(null, e.message); }
  });
}
export const deviceKey = () => nativeCall("dienstKey", "eigenDienstKey", [location.origin]);
export const deviceSign = (challenge) => nativeCall("dienstSign", "eigenDienstSigned", [challenge, location.origin]);
export const deviceLabel = () => { try { return NATIVE?.deviceName?.() || "Telefoon"; } catch { return "Telefoon"; } };
