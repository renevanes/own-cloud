/**
 * De plek waar een app draait die je er zelf bij zette (features/meer.js, src/gebruik/uitbreidingen.ts). De code van zo'n
 * uitbreiding staat in web/uitbreidingen/<id>.js en komt pas binnen als hij aan staat en je hem nodig hebt.
 *
 *   export const onderdeel = { maak: (kit) => ({ show(sub) { … }, leave() { … } }), stijl: true };
 *
 * `kit` is wat elk onderdeel krijgt (zie index.js), met `root` erbij: jouw eigen lege scherm op #deel/<id>/<sub>. Met `stijl` komt
 * <id>.css mee. Alles behalve `maak` mag weg. Een ander onderdeel vraagt iets met (await delen.uitbreidingen.laad("<id>")).jouwFunctie().
 */
function maak(kit, delen) {
  const { esc, me } = kit, tab = document.querySelector("#tab-deel"), geladen = new Map();
  let open = null, beurt = 0;

  const van = (id) => me()?.uitbreidingen?.find((u) => u.id === id);

  /** De code en de opmaak van een onderdeel, voor wie het zelf ergens neerzet (het scherm van een gast, gasten.js). */
  async function code(id) {
    const { onderdeel } = await import(`/uitbreidingen/${id}.js`);
    if (onderdeel.stijl) await new Promise((klaar) => {
      const l = document.createElement("link"); l.rel = "stylesheet"; l.href = `/uitbreidingen/${id}.css`; l.onload = l.onerror = klaar; document.head.append(l);
    });
    return onderdeel;
  }
  function laad(id) {
    if (!/^[a-z][a-z-]*$/.test(id) || !me()?.onderdelen?.includes(id)) return Promise.reject(new Error("Dit onderdeel staat uit. Zet het aan bij Meer."));
    let bezig = geladen.get(id);
    if (!bezig) {
      const vak = document.createElement("section"); vak.className = "deel"; vak.dataset.deel = id; vak.hidden = true; tab.append(vak);
      bezig = (async () => ({ ...await (await code(id)).maak({ ...kit, delen, root: vak }), vak }))();
      geladen.set(id, bezig);
      // Lukte het niet (geen verbinding), dan mag het later opnieuw.
      bezig.catch(() => { geladen.delete(id); vak.remove(); });
    }
    return bezig;
  }
  function leave() { const oud = open; open = null; oud?.leave?.(); }
  /** pad = "<id>" of "<id>/<iets van dat onderdeel>". */
  async function show(pad = "") {
    const [id, ...rest] = pad.split("/"), mijn = ++beurt;
    leave();
    for (const v of tab.querySelectorAll(".deel")) v.hidden = v.dataset.deel !== id;
    const bericht = tab.querySelector(".deel-bericht") ?? tab.appendChild(Object.assign(document.createElement("div"), { className: "deel-bericht" }));
    bericht.innerHTML = geladen.has(id) ? "" : `<h2>${esc(van(id)?.naam ?? "Meer")}</h2><p class="muted">Laden…</p>`;
    try {
      const deel = await laad(id);
      if (mijn !== beurt) return;
      bericht.innerHTML = ""; deel.vak.hidden = false; open = deel;
      await deel.show?.(rest.join("/"));
    } catch (err) {
      if (mijn === beurt) bericht.innerHTML = `<h2>${esc(van(id)?.naam ?? "Meer")}</h2><p class="error" role="alert">${esc(navigator.onLine ? err.message : "Geen verbinding. Open dit onderdeel een keer met internet, dan werkt het daarna ook zonder.")}</p><p><a class="btn" href="#meer/${esc(id)}">Bekijken bij Meer</a></p>`;
    }
  }

  /** Wat aan staat ook bewaren voor als er geen verbinding is (web/sw.js). */
  const bewaar = () => navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ type: "uitbreidingen", ids: me()?.onderdelen ?? [] })).catch(() => {});

  return { laad, code, show, leave, bewaar, ververs: () => open?.ververs?.() };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
