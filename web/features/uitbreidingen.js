import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";

/**
 * Uitbreidingen: onderdelen die je zelf aan- of uitzet (src/gebruik/uitbreidingen.ts), en de plek waar ze draaien. De code van een
 * uitbreiding staat in web/uitbreidingen/<id>.js en komt pas binnen als hij aan staat en je hem nodig hebt.
 *
 *   export const onderdeel = { maak: (kit) => ({ show(sub) { … }, leave() { … } }), stijl: true };
 *
 * `kit` is wat elk onderdeel krijgt (zie index.js), met `root` erbij: jouw eigen lege scherm op #deel/<id>/<sub>. Met `stijl` komt
 * <id>.css mee. Alles behalve `maak` mag weg. Een ander onderdeel vraagt iets met (await delen.uitbreidingen.laad("<id>")).jouwFunctie().
 */
/** Zoveel onderdelen tegelijk op de telefoon; met de regels eromheen past dat op één scherm. */
const PER_BLAD = 7;
const LABEL = { proef: ["Proef", "Werkt, maar kan nog veranderen."], prive: ["Privé", "Alleen voor deze cloud gemaakt."] };

function maak(kit, delen) {
  const { api, esc, me, section } = kit, tab = document.querySelector("#tab-deel"), root = section("uitbreidingen", "Uitbreidingen"), geladen = new Map();
  let stand = null, pakket = null, open = null, beurt = 0, blad = 0, uitleg = null;

  const van = (id) => me()?.uitbreidingen?.find((u) => u.id === id);

  // ───────── Laden en tonen ─────────

  function laad(id) {
    if (!/^[a-z][a-z-]*$/.test(id) || !me()?.onderdelen?.includes(id)) return Promise.reject(new Error("Dit onderdeel staat uit. Zet het aan bij Uitbreidingen."));
    let bezig = geladen.get(id);
    if (!bezig) {
      const vak = document.createElement("section"); vak.className = "deel"; vak.dataset.deel = id; vak.hidden = true; tab.append(vak);
      bezig = (async () => {
        const { onderdeel } = await import(`/uitbreidingen/${id}.js`);
        if (onderdeel.stijl) await new Promise((klaar) => {
          const l = document.createElement("link"); l.rel = "stylesheet"; l.href = `/uitbreidingen/${id}.css`; l.onload = l.onerror = klaar; document.head.append(l);
        });
        return { ...await onderdeel.maak({ ...kit, delen, root: vak }), vak };
      })();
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
    bericht.innerHTML = geladen.has(id) ? "" : `<h2>${esc(van(id)?.naam ?? "Uitbreidingen")}</h2><p class="muted">Laden…</p>`;
    try {
      const deel = await laad(id);
      if (mijn !== beurt) return;
      bericht.innerHTML = ""; deel.vak.hidden = false; open = deel;
      await deel.show?.(rest.join("/"));
    } catch (err) {
      if (mijn === beurt) bericht.innerHTML = `<h2>${esc(van(id)?.naam ?? "Uitbreidingen")}</h2><p class="error">${esc(navigator.onLine ? err.message : "Geen verbinding. Open dit onderdeel een keer met internet, dan werkt het daarna ook zonder.")}</p><p><a class="btn" href="#instellingen/uitbreidingen">Naar Uitbreidingen</a></p>`;
    }
  }

  // ───────── Kiezen ─────────

  const schakel = (o, wat, aan, naam, uit = false) => `<label class="ub-schakel"><span>${naam}</span><input type="checkbox" role="switch" data-deel="${esc(o.id)}" data-wat="${wat}" ${aan ? "checked" : ""} ${uit ? "disabled" : ""} aria-label="${esc(o.naam)}: ${naam}"></label>`;
  const rij = (o) => {
    const l = LABEL[o.label];
    return `<li><span class="tegel">${icoon(o.icoon)}</span><span class="grow"><b>${esc(o.naam)}</b>${l ? `<em class="ub-label ${o.label}" title="${l[1]}">${l[0]}</em>` : ""}<small>${esc(o.uitleg)}</small>
      <span class="ub-keuze">${stand.samen ? schakel(o, "aan", o.aan, "Voor jou", o.vast) + schakel(o, "anderen", o.anderen, "Voor de anderen") : schakel(o, "aan", o.aan, "Aan", o.vast)}${o.aan && o.scherm ? `<a href="#deel/${esc(o.id)}">Openen</a>` : ""}</span></span></li>`;
  };
  /** Op de telefoon één regel per onderdeel, met rechts de schakelaar; tik op de naam voor de hele uitleg, de anderen en Openen. */
  const kort = (o) => {
    const l = LABEL[o.label], uit = uitleg === o.id;
    return `<li class="ub-kort"><button type="button" class="ub-naam" data-uitleg="${esc(o.id)}" aria-expanded="${uit}"><span class="tegel">${icoon(o.icoon)}</span><span class="grow"><b>${esc(o.naam)}</b><small>${esc(o.uitleg)}</small></span></button>
      <label class="switch"><input type="checkbox" role="switch" data-deel="${esc(o.id)}" data-wat="aan" ${o.aan ? "checked" : ""} ${o.vast ? "disabled" : ""} aria-label="${esc(o.naam)}: ${stand.samen ? "Voor jou" : "Aan"}"></label>
      ${uit ? `<div class="ub-meer">${l ? `<p class="muted"><small>${l[0]}: ${l[1]}</small></p>` : ""}<span class="ub-keuze">${stand.samen ? schakel(o, "anderen", o.anderen, "Voor de anderen") : ""}${o.aan && o.scherm ? `<a href="#deel/${esc(o.id)}">Openen</a>` : ""}</span></div>` : ""}</li>`;
  };
  function teken() {
    if (!stand) return;
    const p = stand.pakketten.find((x) => x.id === pakket) ?? stand.pakketten[0]; pakket = p?.id ?? null;
    const klein = phoneScreen(), bladen = klein ? Math.ceil((p?.delen.length ?? 0) / PER_BLAD) : 1; blad = Math.max(0, Math.min(blad, bladen - 1));
    root.innerHTML = `<h2>Uitbreidingen</h2><p class="muted">Zet aan wat je wilt gebruiken. Wat uit staat wordt niet geladen; je gegevens blijven bewaard.</p>
      ${stand.pakketten.length > 1 ? `<div class="ub-pakketten" role="tablist">${stand.pakketten.map((x) => `<button type="button" role="tab" aria-selected="${x === p}" data-pakket="${esc(x.id)}">${esc(x.naam)}</button>`).join("")}</div>` : ""}
      ${p ? `<ul class="ub-lijst">${klein ? p.delen.slice(blad * PER_BLAD, (blad + 1) * PER_BLAD).map(kort).join("") : p.delen.map(rij).join("")}</ul>${bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${bladen}</span><button type="button" class="ghost" data-blad="1" ${blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}` : `<p class="muted">Er is nu niets om uit te kiezen.</p>`}
      <p><a href="#instellingen/apps">Apps van anderen</a></p>
      ${stand.eigenaar ? `<label class="check"><input type="checkbox" data-proef ${stand.proef ? "checked" : ""}><span>Ook proefonderdelen<small class="muted" style="display:block">Die werken, maar kunnen nog veranderen.</small></span></label>` : ""}`;
  }
  function neem(nieuw) {
    stand = nieuw; Object.assign(me(), { onderdelen: nieuw.onderdelen, uitbreidingen: nieuw.uitbreidingen });
    teken(); delen.indeling.opnieuw(); bewaar();
  }
  async function toon() {
    try { neem(await api("/api/uitbreidingen")); } catch (err) { root.innerHTML = `<h2>Uitbreidingen</h2><p class="error">${esc(err.message)}</p>`; }
  }
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pakket], [data-uitleg], [data-blad]"); if (!b) return;
    const { pakket: ander, uitleg: id, blad: stap } = b.dataset;
    if (ander) { pakket = ander; blad = 0; uitleg = null; } else if (id) uitleg = uitleg === id ? null : id; else { blad += Number(stap); uitleg = null; }
    teken(); root.querySelector(ander ? `[data-pakket="${ander}"]` : id ? `[data-uitleg="${id}"]` : `[data-blad="${stap}"]:enabled, [data-blad]:enabled`)?.focus();
  });
  root.addEventListener("change", async (e) => {
    const t = e.target, { deel, wat } = t.dataset; if (deel && t.checked) uitleg = deel; // net aangezet: meteen kunnen openen
    root.querySelectorAll("input").forEach((i) => { i.disabled = true; });
    try { neem(await api(`/api/uitbreidingen${deel ? `/${deel}` : ""}`, { method: "PUT", body: deel ? { [wat]: t.checked } : { proef: t.checked } })); }
    catch (err) { melding(err.message); teken(); }
    root.querySelector(deel ? `[data-deel="${deel}"][data-wat="${wat}"]` : "[data-proef]")?.focus();
  });

  /** Wat aan staat ook bewaren voor als er geen verbinding is (web/sw.js). */
  const bewaar = () => navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ type: "uitbreidingen", ids: me()?.onderdelen ?? [] })).catch(() => {});

  return { laad, show, leave, toon, bewaar, ververs: () => open?.ververs?.() };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "uitbreidingen") d.toon(); } };
