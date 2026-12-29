import { icoon } from "/shared/iconen.js";
import { chips, deelScherm, leeg } from "/shared/deelscherm.js";
import { begin, kort, uitVelden, velden } from "/shared/geheimkeuze.js";
import { maakGeheim, naarCloud, vanBestand } from "/shared/geheimlink.js";
import * as lade from "/shared/lade.js";

export const onderdeel = { maak: createGeheimlink, stijl: true };
/** De links die dit toestel maakte. De cloud kent ze niet, dus alleen hier kun je ze nog eens kopiëren. */
const LADE = "geheimlinks";
const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const maat = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} kB` : `${(n / 1e6).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} MB`);

/** Geheim versturen (src/geheimlink): een tekst of bestand op dit toestel op slot doen, en de link doorgeven. */
export function createGeheimlink(kit) {
  const { root, api, esc, melding, delen, me } = kit, ds = deelScherm(kit, { id: "geheimlink", titel: "Geheim versturen", delen: [], tandwiel: () => probeer(instellen) }), { $, vak } = ds;
  const st = { soort: "tekst", tekst: "", bestand: null, label: false, keuze: null, r: null, bezig: null }; let beurt = 0;
  const probeer = async (f) => { try { return await f(); } catch (e) { melding(e.message); } };
  const zet = (url, method, body) => api(`/api/kluis/geheimlinks${url}`, { method, body });
  vak.innerHTML = `<form class="gl-nieuw"></form><div class="gl-lijst"></div>`; const form = $(".gl-nieuw"), lijst = $(".gl-lijst");
  const knop = (doe, ic, tekst, klas = "ghost") => `<button type="button" class="${klas}" data-doe="${doe}">${icoon(ic)}${tekst}</button>`;

  // ───────── Iets nieuws ─────────
  /** Zonder link kan er niets verstuurd worden: zeg wat er moet gebeuren in plaats van een formulier dat niet werkt. */
  const uit = () => `<p class="gl-let">${icoon("let-op")}<span>${st.r.linksRegel ? "Een regel van je cloud of je groep staat links naar buiten niet toe." : me().owner ? "Links naar buiten staan in je cloud nog uit. Zonder link kan een ander niets openen." : "Links naar buiten staan in deze cloud uit. De eigenaar van de cloud kan het aanzetten."}</span></p>${!st.r.linksRegel && me().owner ? knop("aanzetten", "link", "Links aanzetten", "primary") : ""}`;
  /** Heeft het gekozen bestand het label Vertrouwelijk? Dan geldt wat de eigenaar daarover koos bij Regels, net als bij een gewone link. */
  const regels = () => { const v = st.soort === "bestand" && st.label ? st.r.vertrouwelijk ?? { mag: true, dagen: 7 } : null; return v && { ...v, hooguit: Math.min(st.r.hooguit, v.dagen) }; };
  const NIET = "Dit is vertrouwelijk. Volgens de regels van je cloud mag dat niet met een link naar buiten.";
  function tekenNieuw() {
    if (!st.r.linksAan) { form.innerHTML = uit(); return; }
    st.keuze ??= begin(st.r); const f = st.bestand, v = regels(); if (v) st.keuze.uren = Math.min(st.keuze.uren, v.hooguit * 24);
    form.innerHTML = `${chips("soort", [["tekst", "Tekst"], ["bestand", "Bestand"]], st.soort)}
      ${st.soort === "tekst" ? `<textarea name="tekst" rows="3" maxlength="100000" aria-label="Wat wil je versturen?" placeholder="Bijvoorbeeld een wachtwoord of een code" autocomplete="off" spellcheck="false">${esc(st.tekst)}</textarea>`
        : f ? `<p class="gl-bestand">${icoon("bestand")}<span class="grow"><b>${esc(f.naam)}</b><small>${maat(f.grootte)}</small></span><button type="button" class="ghost icoonknop" data-doe="anders" aria-label="Ander bestand kiezen">${icoon("sluit")}</button></p>`
        : `<div class="gl-knoppen">${knop("toestel", "upload", "Van dit apparaat")}${knop("cloud", "map", "Uit Bestanden")}</div>`}
      ${v ? `<p class="gl-let">${icoon("beveiligd")}<span>${!v.mag ? NIET : v.hooguit === 1 ? "Dit bestand is vertrouwelijk. De link krijgt daarom een wachtwoord en werkt hooguit 1 dag." : `Dit bestand is vertrouwelijk. De link krijgt daarom een wachtwoord en werkt hooguit ${v.hooguit} dagen.`}</span></p>` : ""}
      <button type="button" class="ghost gl-opties" data-doe="opties">${icoon("instellingen")}<span class="grow">${kort(st.keuze, !!v)}</span></button>
      <p class="error" role="alert"></p><div class="gl-knoppen"><button class="primary">${icoon("link")}Maak de link</button></div>`;
  }
  const kies = (bestand, label = false) => { Object.assign(st, { bestand, label }); tekenNieuw(); };
  async function maak() {
    const fout = $(".error", form), k = st.keuze; fout.textContent = "";
    if (st.soort === "tekst" ? !st.tekst.trim() : !st.bestand) { fout.textContent = st.soort === "tekst" ? "Vul eerst in wat je wilt versturen." : "Kies eerst een bestand."; return; }
    const v = regels(); if (v && !v.mag) { fout.textContent = NIET; return; } if (v && !k.wachtwoord) { opties().elements.wachtwoord.focus(); return; }
    const bezig = (st.bezig = { stop: false }), bestand = st.soort === "bestand" ? st.bestand : null;
    ds.venster(`<h3>Op slot doen</h3><p class="gl-stand" role="status">Even geduld…</p>${bestand ? '<progress max="100" value="0" aria-label="Versturen"></progress>' : ""}`); const stop = () => { bezig.stop = true; }; ds.dlg.addEventListener("close", stop, { once: true });
    try {
      const r = await maakGeheim({ ...(bestand ? { bestand } : { tekst: st.tekst, verberg: k.verberg }), label: k.naam || (bestand ? "Bestand" : "Tekst"), wachtwoord: k.wachtwoord, uren: k.uren, keer: k.keer, toon: k.toon },
        { stuur: naarCloud, gestopt: () => bezig.stop, voortgang: (d) => { const p = Math.round(d * 100), s = $(".gl-stand", ds.dlg); if (s && ds.dlg.open) { s.textContent = `Versturen, ${p}%. Houd dit open.`; $("progress", ds.dlg).value = p; } } });
      ds.dlg.removeEventListener("close", stop); const mijn = { ...(await lade.haal(LADE, {})) }, naam = k.naam || (bestand ? bestand.naam : "");
      mijn[r.id] = { link: r.link, naam, slot: !!k.wachtwoord }; lade.zet(LADE, mijn);
      Object.assign(st, { tekst: "", bestand: null, label: false, keuze: null }); await teken(); tekenNieuw(); doorgeven({ id: r.id, vers: true });
    } catch (e) { ds.dlg.removeEventListener("close", stop); if (ds.dlg.open) ds.dlg.close(); fout.textContent = e.message; } finally { st.bezig = null; }
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); if (!st.bezig) void maak(); });
  form.addEventListener("input", (e) => { if (e.target.name === "tekst") st.tekst = e.target.value; });

  // ───────── Wat je verstuurde ─────────
  const naamVan = (g) => lade.lees(LADE, {})[g.id]?.naam || g.naam;
  const stand = (g) => (g.op ? `Geopend op ${moment(g.laatst)}, werkt niet meer` : [g.geopend ? (g.geopend === 1 ? "1 keer geopend" : `${g.geopend} keer geopend`) : "Nog niet geopend", `werkt tot ${moment(g.tot)}`].join(", "));
  const regel = (g) => `<li><button type="button" class="file-row" data-id="${g.id}"><span class="tegel">${icoon(g.op ? "vink" : g.soort === "bestand" ? "bestand" : "tekst")}</span><span class="grow"><b>${esc(naamVan(g))}</b><small>${stand(g)}</small></span></button></li>`;
  function tekenLijst() {
    const items = st.r.items, b = ds.bladen(items, ds.past(66, 500, 20));
    lijst.innerHTML = items.length ? `<h3>Verstuurd</h3><ul class="file-list">${b.deze.map(regel).join("")}</ul>${b.knoppen}` : st.r.linksAan ? `<p class="muted gl-klein">Het gaat op dit apparaat op slot. Alleen wie de link heeft kan het openen, ook je cloud kan het niet lezen. Daarna verdwijnt het vanzelf.</p>` : leeg("verzonden", "Je hebt nog niets verstuurd.");
  }
  /** De link van één geheim, om te sturen of te stoppen. */
  function doorgeven({ id, vers = false }) {
    const g = st.r.items.find((x) => x.id === id), mijn = lade.lees(LADE, {})[id]; if (!g) return;
    const f = ds.venster(`<h3>${vers ? "Je link is klaar" : esc(naamVan(g))}</h3>${vers ? "" : `<p class="muted">${stand(g)}</p>`}
      ${g.op ? `<p>De inhoud is gewist. Deze regel verdwijnt op ${moment(g.tot)}.</p>` : mijn ? `<label>Geef deze link zelf door<textarea name="link" rows="4" readonly class="gl-link">${esc(mijn.link)}</textarea></label>
        <div class="gl-knoppen"><button type="button" class="primary" data-d="kopie">${icoon("kopieer")}Kopieer de link</button>${navigator.share ? `<button type="button" class="ghost" data-d="deel">${icoon("delen")}Versturen</button>` : ""}</div>
        ${mijn.slot ? `<p class="gl-let">${icoon("slot")}<span>Geef het wachtwoord apart door, niet in hetzelfde bericht.</span></p>` : ""}<p class="muted gl-klein">${vers ? `De link staat alleen op dit apparaat. Hij werkt tot ${moment(g.tot)}.` : "De link staat alleen op dit apparaat."}</p>`
        : `<p>De link zelf staat alleen op het apparaat waar je hem maakte. Je cloud kent hem niet. Ben je hem kwijt, stop deze dan en maak een nieuwe.</p>`}
      ${vers ? "" : `<div class="gl-knoppen"><button type="button" class="ghost danger" data-d="weg">${icoon("prullenbak")}${g.op ? "Uit de lijst halen" : "Link stoppen"}</button></div>`}`);
    const doe = {
      kopie: async () => { await navigator.clipboard.writeText(mijn.link); melding("De link is gekopieerd."); }, deel: () => navigator.share({ url: mijn.link }).catch(() => { /* toch niet */ }),
      weg: async () => { if (!g.op && !confirm("De link werkt dan meteen niet meer en de inhoud is weg. Doorgaan?")) return; await zet(`/${id}`, "DELETE"); ds.dlg.close(); melding(g.op ? "Uit de lijst gehaald." : "De link werkt niet meer."); await teken(); },
    };
    f.elements.link?.addEventListener("focus", (e) => e.target.select());
    f.onclick = (e) => { const b = e.target.closest("[data-d]"); if (b) doe[b.dataset.d]().catch((err) => { $(".error", f).textContent = err.message; }); };
  }

  const opties = () => ds.venster(`<h3>Hoe werkt de link?</h3>${velden({ ...st.r, ...regels() }, st.keuze, { tekst: st.soort === "tekst", moetSlot: !!regels(), esc })}`, (f) => { st.keuze = uitVelden(f, st.keuze); tekenNieuw(); }, { knop: "Klaar" });
  async function instellen() {
    if (!st.r) return; ds.venster(`<h3>Zo begint een nieuwe link</h3><p class="muted">Per keer kun je het nog anders kiezen.</p>${velden(st.r, begin(st.r), { eigen: true, esc })}`, async (f) => {
      const { uren, keer, verberg, toon } = uitVelden(f, {}); await zet("/keuzes", "PUT", { uren: uren === st.r.dagen * 24 ? null : uren, keer, verberg, toon }); st.keuze = null; await teken(); tekenNieuw(); melding("Bewaard.");
    });
  }
  const doe = {
    opties, anders: () => kies(null), toestel: async () => { const f = await ds.kiesBestand(""); if (f) kies(vanBestand(f)); },
    cloud: () => delen.bijlagen.uitBestanden("Wat wil je versturen?", async (l) => {
      if (l.length !== 1) throw new Error("Kies één bestand. Meer bestanden? Zet ze dan eerst in een zip."); if (l[0].vertrouwelijk && st.r.vertrouwelijk?.mag === false) throw new Error(NIET);
      const [f] = l, r = await fetch(f.adres ?? `/api/bestanden/${f.id}/inhoud/${encodeURIComponent(f.naam)}`); if (!r.ok) throw new Error("Dit bestand is nu niet te openen. Probeer het zo opnieuw.");
      kies(vanBestand(await r.blob(), f.naam), !!f.vertrouwelijk);
    }),
    aanzetten: () => ds.venster(`<h3>Links aanzetten</h3><p>Dit staat nog uit, zodat er nooit per ongeluk iets openbaar wordt. Zet het één keer aan met je wachtwoord.</p><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>`, async (f) => {
      await api("/api/security/file-links", { method: "POST", body: { open: true, password: f.password.value, code: f.code.value } }); await teken(); tekenNieuw();
    }, { knop: "Aanzetten" }),
  };
  root.addEventListener("click", (e) => {
    const b = e.target.closest(".ds-vak [data-doe], .ds-vak [data-soort], .ds-vak [data-blad], .ds-vak [data-id]"); if (!b) return;
    if (b.dataset.soort) { st.soort = b.dataset.soort; return tekenNieuw(); } if (b.dataset.blad) { ds.blad += Number(b.dataset.blad); return tekenLijst(); } if (b.dataset.id) return doorgeven({ id: b.dataset.id });
    void probeer(() => doe[b.dataset.doe]());
  });

  async function teken() {
    const mij = ++beurt; let r; try { [r] = await Promise.all([zet("", "GET"), lade.haal(LADE, {})]); } catch (e) { if (mij === beurt && !st.r) lijst.innerHTML = leeg("fout", esc(e.message)); return; } if (mij !== beurt) return;
    const eerst = !st.r || st.r.linksAan !== r.linksAan; st.r = r;
    // Wat hier niet meer in de lijst staat is voorbij: dan hoeft dit toestel de link ook niet meer te kennen.
    const mijn = lade.lees(LADE, {}), over = Object.fromEntries(Object.entries(mijn).filter(([id]) => r.items.some((g) => g.id === id))); if (Object.keys(over).length !== Object.keys(mijn).length) lade.zet(LADE, over);
    $(".ds-tandwiel").hidden = !r.linksAan; if (eerst) tekenNieuw(); tekenLijst(); // wie iets invult, houdt zijn tekst
  }
  return {
    show: async () => { if (ds.dlg.open && !st.bezig) ds.dlg.close(); ds.kop("", "Geheim versturen"); await teken(); }, ververs: () => teken(),
    leave: () => { beurt++; }, // wat je typte blijft staan: je haalt misschien net iets op bij je wachtwoorden
  };
}
