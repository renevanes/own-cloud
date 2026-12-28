/**
 * Back-ups van andere apps (src/appbackups): de Eigen Cloud-app is op Android een plek om in te bewaren. Hier zet je dat aan, zie je
 * per telefoon wat er staat, en haal je iets terug. Aanzetten en de stand van het versturen lopen via de app (Bewaarplek.java).
 */
import { icoon } from "/shared/iconen.js";
import { bytes, datumTijd } from "/shared/weergave.js";

const PER_KEER = 12;

export function createAppbackups({ api, esc, section, melding }) {
  const root = section("appbackups", "Back-ups van andere apps"), phone = window.EigenPhone ?? null;
  /** pad = waar je kijkt ("" = de telefoons), weg = kijken naar wat opgeruimd is. */
  const st = { pad: "", weg: false, toon: PER_KEER }; let beurt = 0, klok;
  const app = (doe = "stand") => { try { return typeof phone?.bewaarplek === "function" ? JSON.parse(phone.bewaarplek(doe)) : null; } catch { return null; } };
  const items = (n) => (n === 1 ? "1 bestand" : `${Number(n).toLocaleString("nl-NL")} bestanden`);
  const grootte = (n) => (n < 1000 ? `${n} bytes` : bytes(n));
  const naam = (pad) => pad.slice(pad.lastIndexOf("/") + 1);

  /** De regel over wat er nu op deze telefoon gebeurt. */
  function stand(a) {
    if (a.bezig) return a.wacht ? `Bezig met versturen, nog ${items(a.wacht)}.` : "Bezig met bijwerken…";
    if (a.fout) return a.fout;
    if (a.wacht) return a.wifi ? `Wacht op wifi: ${items(a.wacht)}.` : `Wacht op internet: ${items(a.wacht)}.`;
    return a.laatst ? `Alles staat in je cloud. Bijgewerkt: ${datumTijd(a.laatst)}.` : "Klaar voor de eerste back-up.";
  }
  function telefoon() {
    const a = app();
    if (!a) return phone ? `<p class="muted">Werk eerst de Eigen Cloud-app bij.</p>` : `<p class="muted">Aanzetten doe je op je Android-telefoon, in de Eigen Cloud-app op dit scherm.</p>`;
    const schakel = (doe, aan, titel, klein) => `<label class="switch"><input type="checkbox" data-doe="${doe}" ${aan ? "checked" : ""}><span><b>${titel}</b><small>${klein}</small></span></label>`;
    return `${schakel("aan", a.aan, "Deze telefoon als bewaarplek", "Andere apps kunnen dan Eigen Cloud kiezen als map voor hun back-up.")}
      ${a.aan ? `${schakel("wifi", a.wifi, "Alleen versturen via wifi", "Tot die tijd staat de back-up op je telefoon.")}
      <p data-stand role="status">${esc(stand(a))}</p>
      <div class="row"><button type="button" class="ghost" data-doe="nu">Nu versturen</button><button type="button" class="ghost" data-doe="proef">Proef doen</button></div>
      <details class="fold"><summary>Zo stel je René Tools in</summary><ol><li>Open Tools en ga naar Instellingen, Backup-map.</li><li>Kies links in het menu Eigen Cloud en dan de map <b>${esc(a.telefoon)}</b>.</li><li>Tik op Deze map gebruiken.</li><li>Zet bij Alles back-uppen ook Versleutelen aan. Dan kan alleen jij de back-up lezen, met het wachtwoord dat je daar kiest.</li></ol><p class="muted">Je oude back-ups blijven staan waar ze nu staan.</p></details>` : ""}`;
  }

  async function telefoons() {
    const r = await api("/api/appbackups");
    return `<h2>Back-ups van andere apps</h2><p class="muted">Een plek in je cloud waar andere apps hun back-up neerzetten, zoals sms en oproepen uit René Tools. Alles gaat mee in de back-up van je cloud.</p>
      ${telefoon()}
      <h3>In je cloud</h3>${r.telefoons.length ? `<ul class="feature-list">${r.telefoons.map((t) => `<li><button type="button" class="link grow" data-pad="${esc(t.naam)}"><b>${esc(t.naam)}</b><small>${items(t.aantal)}, ${grootte(t.bytes)}</small><small>Laatst iets nieuws: ${datumTijd(t.laatste)}</small></button>${t.leesbaar ? "" : `<span class="val">Versleuteld</span>`}</li>`).join("")}</ul>` : `<p>Er staat nog niets.</p>`}
      ${r.telefoons.some((t) => t.leesbaar) ? `<p class="muted">Niet alles is door de app zelf versleuteld. Wie je server beheert, zou dat kunnen lezen. In René Tools zet je Versleutelen aan bij Alles back-uppen.</p>` : ""}`;
  }
  async function map() {
    const r = await api(`/api/appbackups/map?in=${encodeURIComponent(st.pad)}${st.weg ? "&weg=1" : ""}`), top = !st.pad.includes("/"), l = r.bestanden.slice(0, st.toon);
    const mappen = r.mappen.map((m) => `<li><button type="button" class="link grow" data-pad="${esc(`${st.pad}/${m.naam}`)}"><b>${esc(m.naam)}</b><small>${items(m.aantal)}, ${grootte(m.bytes)}</small></button>${icoon("rechts", "chev")}</li>`).join("");
    const rijen = l.map((b) => `<li><span class="grow"><b>${esc(naam(b.pad))}</b><small>${datumTijd(b.gewijzigd)}, ${grootte(b.grootte)}${b.dicht ? ", versleuteld" : ""}</small></span>${st.weg ? `<button type="button" class="ghost" data-terug="${b.id}">Terugzetten</button>` : `<a class="btn ghost icoonknop" href="/api/appbackups/items/${b.id}/inhoud" download="${esc(naam(b.pad))}" aria-label="Downloaden: ${esc(naam(b.pad))}">${icoon("download")}</a>`}</li>`).join("");
    return `<h2>${esc(naam(st.pad))}</h2><p><button type="button" class="ghost" data-op>${icoon("links")} Terug</button></p>
      ${st.weg ? `<p class="muted">Dit ruimde de app zelf op. Na ${r.bewaarDagen ?? 30} dagen gaat het vanzelf definitief weg.</p>` : ""}
      ${mappen || rijen ? `<ul class="feature-list">${mappen}${rijen}</ul>` : `<p>${st.weg ? "Er is niets opgeruimd." : "Deze map is leeg."}</p>`}
      ${r.bestanden.length > st.toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}
      ${top ? `<div class="row">${st.weg ? `<button type="button" class="ghost danger" data-wis="weg">Definitief wissen</button>` : `<button type="button" class="ghost" data-weg>Opgeruimd</button><button type="button" class="ghost danger" data-wis="alles">Alles van deze telefoon wissen</button>`}</div>` : ""}`;
  }
  async function laad() {
    const mijn = ++beurt; clearInterval(klok);
    let html; try { html = await (st.pad ? map() : telefoons()); } catch (err) { html = `<h2>Back-ups van andere apps</h2><p class="error" role="alert">${esc(err.message)}</p>${st.pad ? `<button type="button" class="ghost" data-op>Terug</button>` : ""}`; }
    if (mijn !== beurt) return;
    root.innerHTML = html;
    if (!st.pad && app()?.aan) { // zolang je kijkt loopt de stand mee
      let was = app().wacht;
      klok = setInterval(() => {
        const p = root.querySelector("[data-stand]"), a = app(); if (root.hidden || !p || !a) return clearInterval(klok);
        const zin = stand(a); if (p.textContent !== zin) p.textContent = zin;
        if (was && !a.wacht) laad(); was = a.wacht;
      }, 2000);
    }
  }
  const naar = (pad, weg = false) => { Object.assign(st, { pad, weg, toon: PER_KEER }); return laad(); };

  root.onchange = (e) => {
    const { doe } = e.target.dataset; if (!doe) return;
    if (doe === "aan" && !e.target.checked && !confirm("Andere apps kunnen hier dan niets meer bewaren. Wat al in je cloud staat blijft. Wat nog niet verstuurd is, gaat van je telefoon. Doorgaan?")) { e.target.checked = true; return; }
    app(`${doe}:${e.target.checked ? 1 : 0}`); laad();
  };
  root.onclick = async (e) => {
    const k = e.target.closest("button"); if (!k) return; const d = k.dataset;
    try {
      if (d.pad) return await naar(d.pad);
      if ("op" in d) return await naar(st.weg ? st.pad : st.pad.includes("/") ? st.pad.slice(0, st.pad.lastIndexOf("/")) : "");
      if ("weg" in d) return await naar(st.pad, true);
      if ("meer" in d) { st.toon += PER_KEER; return await laad(); }
      if (d.doe === "nu") { app("nu"); melding("Versturen begint zodra het kan."); }
      if (d.doe === "proef") { k.disabled = true; app("proef"); }
      if (d.terug) { await api(`/api/appbackups/items/${d.terug}/terugzetten`, { method: "POST", body: {} }); app("ververs"); await laad(); melding("Teruggezet op dezelfde plek."); }
      if (d.wis) {
        if (!confirm(d.wis === "alles" ? "Alle back-ups van deze telefoon definitief uit je cloud wissen? Dit kun je hier niet ongedaan maken." : "Wat de app opruimde definitief wissen? Dit kun je hier niet ongedaan maken.")) return;
        await api("/api/appbackups/wissen", { method: "POST", body: { telefoon: st.pad, alles: d.wis === "alles" } }); app("ververs"); await naar(d.wis === "alles" ? "" : st.pad); melding("Gewist.");
      }
    } catch (err) { melding(err.message); }
  };
  // De proef: een andere app nadoen, van bewaren tot teruglezen uit de cloud.
  window.addEventListener("eigenphone", (e) => {
    if (e.detail?.type !== "bewaarplek") return;
    if (!root.hidden) laad();
    melding(e.detail.error || "De proef is gelukt: bewaard, verstuurd, teruggelezen en weer opgeruimd.");
  });
  return { show: (sec) => { if (sec === "appbackups") return naar(""); clearInterval(klok); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createAppbackups, instellingen: (d, naam) => d.show(naam) };
