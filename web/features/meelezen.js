/**
 * Houdt je leeslijst op dit toestel bij (web/uitbreidingen/later-lezen/mee.js), ook als je Later lezen niet opent: een pagina die je
 * vanuit een andere app deelde, is dan straks zonder internet te lezen. Er laadt niets zolang het onderdeel uit staat.
 */
const ELKE = 10 * 60_000;
function maak({ api, me }) {
  let laatst = 0;
  async function kijk() {
    if (document.hidden || !navigator.onLine || !me() || Date.now() - laatst < ELKE) return;
    if (!me().onderdelen?.includes("later-lezen")) { await window.caches?.delete("eigen-private-later-lezen"); return; }
    laatst = Date.now();
    try { await (await import("/uitbreidingen/later-lezen/mee.js")).bij(api); } catch { laatst = 0; } // straks weer
  }
  setInterval(() => void kijk().catch(() => {}), 60_000);
  document.addEventListener("visibilitychange", () => void kijk().catch(() => {}));
  addEventListener("online", () => { laatst = 0; void kijk().catch(() => {}); });
  setTimeout(() => void kijk().catch(() => {}), 8000);
  return { kijk };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
