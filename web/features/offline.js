import { foldSections } from "./fold.js";
const KEUZES = [["mail", "Mail die je opent"], ["calendar", "Agenda's die je opent"], ["contacts", "Contacten"], ["notes", "Taken en notities die je opent"], ["photos", "Fotolijsten en kleine voorbeelden"], ["queue", "Agenda- en contactwijzigingen en concepten in een wachtrij bewaren"]];
export function createOffline({ api, esc, section }) {
  const root = section("offline", "Offline op dit apparaat"), banner = document.querySelector("#offlineBanner");
  let registration, starting;
  async function start() {
    if (!navigator.serviceWorker) return;
    if (!starting) starting = navigator.serviceWorker.register("/sw.js").then(async (r) => { registration = r; await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise((resolve) => {
        // Nam de worker de andere pagina's al over net voordat deze pagina erbij kwam, dan komt dit bericht nooit: niet eeuwig wachten (uitloggen wacht hierop).
        navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }); setTimeout(resolve, 2000);
      });
      setInterval(() => { if (navigator.onLine) message("sync").catch(() => {}); }, 60_000);
    });
    // Werkt de worker hier al, dan niet wachten op het kijken naar een nieuwe versie: bij een storing komt daar geen antwoord op.
    if (navigator.serviceWorker.controller) starting.catch(() => {}); else await starting;
    update();
    if (!klaargezet) { klaargezet = true; await vanzelf().catch(() => { klaargezet = false; }); vulAan(); setInterval(vulAan, 5 * 60_000); }
  }
  /** In de app op je telefoon staat offline bewaren vanzelf aan, tot je het hier zelf uitzet. In een gewone browser kies je er zelf voor. */
  let klaargezet = false;
  const uitgezet = (v) => { try { if (v === undefined) return !!localStorage.getItem("eigen.offline.uit"); if (v) localStorage.setItem("eigen.offline.uit", "1"); else localStorage.removeItem("eigen.offline.uit"); } catch { /* geen opslag */ } return false; };
  async function vanzelf() {
    if (!window.EigenPhone || uitgezet() || (await message("status")).config?.mail !== undefined) return;
    await message("configure", { choices: Object.fromEntries(KEUZES.map(([naam]) => [naam, true])) });
    navigator.storage?.persist?.().catch(() => {});
  }
  /** Alvast klaarzetten wat je zonder verbinding nodig hebt (sw.js kijkt zelf of er iets veranderd is). */
  const vulAan = () => { if (navigator.onLine && !document.hidden) message("voorraad").catch(() => {}); };
  async function message(type, extra = {}) {
    await start(); const worker = navigator.serviceWorker?.controller ?? registration?.active;
    if (!worker) throw new Error("Offline toegang vraagt een browser met service workers en een beveiligd adres.");
    const channel = new MessageChannel();
    return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error("Offline instellingen zijn nog niet beschikbaar.")), 15000); channel.port1.onmessage = (e) => { clearTimeout(timer); channel.port1.close(); e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.value); }; worker.postMessage({ type, ...extra }, [channel.port2]); });
  }
  // ───────── Bestanden die je zelf offline bewaart ─────────
  const ids = new Set(); let checked = 0;
  async function keep(file, onProgress = () => {}) {
    const { id, naam, grootte, gewijzigd, soort } = file, copy = { id, naam, grootte, gewijzigd, soort };
    const to = await message("keep-start", { file: copy });
    navigator.storage?.persist?.().catch(() => {}); // anders mag de telefoon het bij ruimtegebrek zelf opruimen
    const r = await fetch(`/api/bestanden/${id}/inhoud/${encodeURIComponent(naam)}`);
    if (r.status !== 200) throw new Error("Het bestand kon niet worden opgehaald.");
    let got = 0; const count = new TransformStream({ transform(part, out) { got += part.length; onProgress(got / Math.max(1, grootte)); out.enqueue(part); } });
    try { await (await caches.open(to.cache)).put(to.key, new Response(r.body.pipeThrough(count), { headers: r.headers })); }
    catch { await message("keep-drop", { id }).catch(() => {}); throw new Error("Bewaren lukte niet. Is er nog genoeg ruimte op dit apparaat?"); }
    await message("keep-done", { file: copy, identity: to.identity }); ids.add(id);
  }
  /** Welke bestanden zijn hier bewaard? Met verbinding wordt hooguit elke tien minuten gekeken of ze nog kloppen. */
  async function kept() {
    if (!navigator.serviceWorker || !window.caches) return ids;
    const read = async () => { const list = await message("kept"); ids.clear(); for (const f of list) ids.add(f.id); };
    await read();
    if (ids.size && navigator.onLine && Date.now() - checked > 600_000) { checked = Date.now(); for (const f of await message("keep-check")) await keep(f).catch(() => {}); await read(); }
    return ids;
  }
  const files = { can: () => !!navigator.serviceWorker && !!window.caches, has: (id) => ids.has(id), keep, kept, drop: async (id) => { await message("keep-drop", { id }); ids.delete(id); } };
  let updating = false;
  async function update() {
    if (updating || !navigator.serviceWorker?.controller) return;
    updating = true;
    try { const s = await message("status"); const count = s.queue.length;
      banner.hidden = navigator.onLine && !s.weg && !count;
      banner.textContent = `${!navigator.onLine ? "Offline — je ziet eerder bewaarde gegevens. " : s.weg ? "Je cloud is nu niet bereikbaar. Je ziet wat op dit apparaat is bewaard. " : ""}${count ? `${count} wijziging${count === 1 ? "" : "en"} op dit apparaat in de wachtrij. Bekijk Offline bij Instellingen.` : ""}`;
    } catch { /* initial worker startup */ } finally { updating = false; }
  }
  const fold = { open: "Wat je bewaart" };
  async function render() {
    try { const s = await message("status"), c = s.config ?? {};
      root.innerHTML = `<h2>Offline op dit apparaat</h2><h3>Wat je bewaart</h3><p>Bewaar alleen op je eigen apparaat. Je browser bewaart gekozen gegevens tot 7 dagen na je laatste verbinding, tot 100 MB. Ze zijn leesbaar voor iemand die dit browserprofiel kan openen. Bestanden waarbij je zelf <b>Offline bewaren</b> koos blijven langer: tot 30 dagen na je laatste verbinding, samen tot 1 GB. Uitloggen, een andere account of een ongeldige sessie wist de lokale gegevens en de wachtrij.</p><form id="offlineForm" class="form narrow-form">${KEUZES.map(([name, label]) => `<label class="check"><input type="checkbox" name="${name}" ${c[name] ? "checked" : ""}> ${label}</label>`).join("")}<button class="primary">Offline toegang inschakelen</button><button type="button" id="clearOffline" class="ghost danger">Alles wissen en uitschakelen</button></form><p class="error" id="offlineMessage" role="status"></p><h3>Wijzigingen op dit apparaat</h3><p>Ze gaan naar je cloud zodra je verbinding hebt. Een conflict wordt bewaard om te controleren; het overschrijft de serverversie niet.</p><ul class="feature-list">${s.queue.map((r) => `<li class="stack"><b>${esc(r.method)} ${esc(r.url)}</b><span>${r.status === "pending" ? "Wacht op verbinding" : esc(r.error || r.status)}</span><details><summary>Mijn wijziging bekijken</summary><pre>${esc(r.body || "Verwijderen")}</pre></details>${r.status !== "pending" ? '<p>Haal de huidige gegevens op in de app en pas je gewenste wijziging opnieuw toe. Verwijder deze oude poging daarna uit de wachtrij.</p>' : ""}<button class="ghost danger" data-discard="${esc(r.id)}">Deze poging verwijderen</button></li>`).join("") || "<li>De wachtrij is leeg.</li>"}</ul><button id="syncOffline" class="ghost">Nu synchroniseren</button>`;
      foldSections(root, fold);
      root.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const choices = Object.fromEntries([...e.target.querySelectorAll("input")].map((input) => [input.name, input.checked]));
        try { await message("configure", { choices }); uitgezet(false); vulAan(); await api("/api/me"); root.querySelector("#offlineMessage").textContent = "Ingeschakeld. Gegevens die je vanaf nu opent worden bewaard."; } catch (err) { root.querySelector("#offlineMessage").textContent = err.message; }
      };
      root.querySelector("#clearOffline").onclick = async () => { if (!confirm("Lokale gegevens en nog niet gesynchroniseerde wijzigingen wissen?")) return; await message("clear"); uitgezet(true); render(); };
      root.querySelector("#syncOffline").onclick = async () => { try { await message("sync"); render(); } catch (err) { root.querySelector("#offlineMessage").textContent = err.message; } };
      root.onclick = async (e) => { const b = e.target.closest("[data-discard]"); if (b && confirm("Deze lokale wijziging verwijderen?")) { await message("discard", { id: b.dataset.discard }); render(); } };
    } catch (err) { root.textContent = err.message; }
  }
  navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data.type === "offline-status") update(); });
  window.addEventListener("online", () => { message("sync").catch(() => {}); update(); }); window.addEventListener("offline", update);
  return { start, files, message, show: (name) => name === "offline" ? render() : undefined, clear: () => message("clear").catch(() => {}) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOffline, instellingen: (d, naam) => d.show(naam) };
