import { openVak } from "./slotvak.js";
/**
 * Een vak op slot voor een pagina die zelf iets op dit toestel bewaart (boeken, je leeslijst, een handtekening). Het geheim komt van de service
 * worker (web/sw-slot.js) en geldt alleen voor dit vak. Neem een naam die met "eigen-private-" begint: uitloggen wist hem dan.
 */
export async function vak(naam) {
  if (!navigator.serviceWorker?.controller && !(await navigator.serviceWorker?.getRegistration())) throw new Error("Bewaren op dit apparaat kan nu niet."); // geen wachten op iets wat er niet komt
  const sw = navigator.serviceWorker?.controller ?? (await Promise.race([navigator.serviceWorker?.ready, new Promise((r) => setTimeout(r, 5000))]))?.active;
  if (!sw) throw new Error("Bewaren op dit apparaat kan nu niet.");
  const kanaal = new MessageChannel(), geheim = await new Promise((klaar, mis) => {
    setTimeout(() => mis(new Error("Bewaren op dit apparaat kan nu niet.")), 10_000);
    kanaal.port1.onmessage = (e) => (e.data.error ? mis(new Error(e.data.error)) : klaar(e.data.value)); sw.postMessage({ type: "slot-vak", naam, app: !!window.EigenPhone }, [kanaal.port2]);
  });
  kanaal.port1.close(); return openVak(naam, geheim);
}
