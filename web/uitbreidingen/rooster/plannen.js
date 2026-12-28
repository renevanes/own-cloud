import { keus, leeg, smal } from "/shared/deelscherm.js";
import { icoon } from "/shared/iconen.js";
import { dagNaam, dagstrook, maandag, nummer, PAPIER, plus, raster, uren, van, weekbalk } from "./blad.js";
import { dienstVenster, letZin } from "./dienst.js";

/** Het rooster maken. Wat je hier zet ziet het team pas als je deelt. */
export function maakPlannen(ctx) {
  const { ds, dlg, zet, esc, melding, teken, st, delen } = ctx; let r = null;
  const mens = (id) => r.mensen.find((m) => m.id === id), naam = (id) => (id === null ? "" : mens(id)?.naam ?? ""), let_ = (d) => d.let.map((l) => letZin(l, naam(d.wie))).join(" ");
  const WEG = (w) => (w.stand === "gevraagd" ? "Verlof aangevraagd" : w.soort === "ziek" ? "Ziek" : w.half ? "Halve dag vrij" : "Verlof");
  const urenVan = (m) => (m.uren === null ? uren(m.gepland) : `${(m.gepland / 60).toLocaleString("nl-NL", { maximumFractionDigits: 2 })} van ${uren(m.uren)}`);
  const kop = () => (st.basis.maak.length > 1 ? `<div class="ro-welk">${keus("rooster", "Rooster", st.basis.maak.map((m) => [m.id, m.id ? esc(m.naam) : "Iedereen"]), r.rooster)}</div>` : "");

  async function html() {
    const maak = st.basis.maak; if (!maak.some((m) => m.id === st.rooster)) st.rooster = st.basis.laatst;
    r = await zet(`/plan?${new URLSearchParams({ week: st.week, rooster: st.rooster })}`, "GET"); if (r.leden < 1) return `${kop()}${leeg("personen", "In deze groep zit nog niemand.")}`;
    const wacht = st.basis.beslis.length + st.basis.botst.length, knop = (doe, ic, tekst, klas = "ghost") => `<button type="button" class="${klas}" data-doe="${doe}">${icoon(ic)}${tekst}</button>`;
    const balk = `<div class="ro-balk">${weekbalk(st.week)}${kop()}<div class="ro-knoppen">${knop("kopie", "herhaal", "Week overnemen")}${smal() ? "" : knop("papier", "print", "Afdrukken")}${knop("uren", "klok", "Uren")}</div></div>`;
    const aandacht = wacht ? `<button type="button" class="ro-nu" data-doe="aandacht">${icoon("let-op")}<span class="grow">${wacht === 1 ? "Eén ding vraagt je aandacht" : `${wacht} dingen vragen je aandacht`}</span>${icoon("rechts")}</button>` : "";
    const deelbalk = r.teDelen ? `<div class="ro-deel"><span class="grow">${r.teDelen === 1 ? "Eén wijziging ziet het team nog niet" : `${r.teDelen} wijzigingen ziet het team nog niet`}</span>${knop("delen", "verzonden", "Delen", "primary")}</div>` : "";
    return `${aandacht}${balk}${smal() ? telefoon() : raster({ r, mensen: r.mensen, esc, vandaag: st.basis.vandaag, plan: { let: let_, weg: WEG, uren: urenVan } })}${deelbalk}`;
  }
  /** Eén dag tegelijk: wie werkt er, en wie is er niet. */
  function telefoon() {
    const l = r.diensten.filter((d) => d.dag === st.dag), weg = r.mensen.filter((m) => m.weg.some((w) => w.van <= st.dag && w.tot >= st.dag)), dicht = r.dagen.find((d) => d.dag === st.dag)?.dicht, p = ds.bladen(l, ds.past(62, 470 + (weg.length ? 40 : 0) + (st.basis.maak.length > 1 ? 50 : 0)));
    return `${dagstrook(r, st.dag, (d) => d.let.length)}${dicht ? `<p class="muted ro-regel">${`Dicht: ${esc(dicht)}`}</p>` : ""}${weg.length ? `<p class="muted ro-regel">${`Afwezig: ${weg.map((m) => esc(m.naam)).join(", ")}`}</p>` : ""}
      ${l.length ? `<ul class="file-list">${p.deze.map((d) => { const z = let_(d); return `<li><button type="button" class="file-row" data-dienst="${d.id}"><span class="ro-tijd">${van(d)}</span><span class="grow"><b>${d.wie === null ? "Open dienst" : esc(naam(d.wie))}</b><small>${z ? `<span class="ro-let">${esc(z)}</span>` : [esc(d.taak), d.nieuw ? "nog niet gedeeld" : ""].filter(Boolean).join(" · ")}</small></span>${z ? icoon("let-op") : ""}</button></li>`; }).join("")}</ul>${p.knoppen}` : `<p class="muted ro-regel">Op deze dag werkt nog niemand.</p>`}
      <button type="button" class="ghost ro-erbij" data-zet="" data-op="${st.dag}">${icoon("plus")}Dienst toevoegen</button>`;
  }

  // ───────── Wat je kunt doen ─────────
  function deel() {
    const l = r.diensten.filter((d) => d.let.length), wie = r.telaat.map(esc);
    ds.venster(`<h3>${`Week ${nummer(st.week)} delen`}</h3><p>Het team ziet daarna dit rooster. Wie er iets van merkt krijgt één bericht, en de diensten staan in ieders agenda.</p>
      ${l.length || wie.length ? `<ul class="ro-lijstlet">${l.slice(0, 3).map((d) => `<li class="let">${icoon("let-op")}<span>${dagNaam(d.dag)}: ${esc(let_(d))}</span></li>`).join("")}${l.length > 3 ? `<li><span>${`En nog ${l.length - 3}.`}</span></li>` : ""}${wie.length ? `<li class="let">${icoon("let-op")}<span>${`${wie.join(", ")}: oproepkracht, en dit is minder dan vier dagen vooraf. Verandert een eerdere oproep, dan blijft het loon daarvan staan.`}</span></li>` : ""}</ul>` : ""}`,
    async () => { const uit = await zet("/delen", "POST", { rooster: r.rooster, week: st.week }); melding(uit.mensen ? (uit.mensen === 1 ? "Gedeeld. Eén collega krijgt bericht." : `Gedeeld. ${uit.mensen} collega's krijgen bericht.`) : "Gedeeld."); }, { daarna: teken, knop: "Delen" });
  }
  function kopie() {
    ds.venster(`<h3>${`Week ${nummer(st.week)} invullen`}</h3><p>Neem de diensten van een eerdere week over. Wie dan verlof heeft, krijgt geen dienst: die staat dan open.</p>${keus("van", "Overnemen van", [1, 2, 3, 4].map((n) => { const w = plus(st.week, -7 * n); return [w, `Week ${nummer(w)}, vanaf ${dagNaam(w, { day: "numeric", month: "long" })}`]; }), plus(st.week, -7))}`,
      async (f) => { const uit = await zet("/plan/kopie", "POST", { rooster: r.rooster, van: f.van.value, naar: st.week }); melding(!uit.gemaakt ? "Alles stond er al." : uit.open ? `${uit.gemaakt} diensten overgenomen, waarvan ${uit.open} open.` : `${uit.gemaakt} diensten overgenomen.`); }, { daarna: teken, knop: "Overnemen" });
  }
  function aandacht() {
    const b = st.basis, form = ds.venster(`<h3>Dit vraagt je aandacht</h3><ul class="ro-vragen">${b.beslis.map((v) => `<li><span class="grow"><b>${dagNaam(v.dag)}, ${van(v)}</b><small>${v.van ? `${esc(v.naar)} wil de dienst van ${esc(v.van)} overnemen` : `${esc(v.naar)} wil deze open dienst`}</small></span><button type="button" class="ghost icoonknop" data-nee="${v.id}" aria-label="Niet goed">${icoon("sluit")}</button><button type="button" class="ghost icoonknop" data-ja="${v.id}" aria-label="Goedkeuren">${icoon("vink")}</button></li>`).join("")}
      ${b.botst.map((d) => `<li><span class="grow"><b>${dagNaam(d.dag)}, ${van(d)}</b><small>${`${esc(d.naam)} staat ingeroosterd, maar is er dan niet`}</small></span><button type="button" class="ghost" data-naar="${d.dag}" data-in="${d.rooster}">${icoon("rechts")}Bekijken</button></li>`).join("")}</ul>`);
    form.onclick = async (e) => { const k = e.target.closest("[data-ja],[data-nee],[data-naar]"); if (!k) return; if (k.dataset.naar) { dlg.close(); st.rooster = Number(k.dataset.in); st.dag = k.dataset.naar; st.week = maandag(st.dag); return teken(); }
      k.disabled = true; try { await zet(`/verzoeken/${k.dataset.ja ?? k.dataset.nee}/besluit`, "POST", { goed: !!k.dataset.ja }); k.closest("li").remove(); await teken(); if (!form.querySelector("li")) dlg.close(); } catch (err) { k.disabled = false; form.querySelector(".error").textContent = err.message; } };
  }
  /** Afgesproken uren, en of iemand een oproepkracht is. */
  function mensVenster(m) {
    ds.venster(`<h3>${esc(m.naam)}</h3><label>Afgesproken uren per week<input name="uren" inputmode="decimal" maxlength="5" value="${m.uren === null ? "" : (m.uren / 60).toLocaleString("nl-NL", { maximumFractionDigits: 2, useGrouping: false })}" placeholder="Bijvoorbeeld 32"></label><label class="check"><input type="checkbox" name="oproep" ${m.oproep ? "checked" : ""}> Oproepkracht</label><p class="muted">Je ziet dan bij het plannen hoeveel uur er nog over is. Een oproepkracht hoort het minstens vier dagen vooraf; we zeggen het als dat niet lukt.</p>`,
      async (f) => { const s = f.uren.value.trim().replace(",", "."), n = Number(s); if (s && !(n >= 0 && n <= 168)) throw new Error("Vul de uren in als 32 of 32,5"); await zet(`/mensen/${m.id}`, "PUT", { uren: s ? Math.round(n * 60) : null, oproep: f.oproep.checked }); }, { daarna: teken });
  }
  const papier = () => delen.afdrukken.print(`Rooster week ${nummer(st.week)}`, `<h1>${`Rooster week ${nummer(st.week)}`}</h1>${raster({ r, mensen: r.mensen.filter((m) => r.diensten.some((d) => d.wie === m.id)), esc, papier: true, plan: { let: () => "", weg: () => "Afwezig" } })}`, PAPIER);
  return { html, mensVenster, doe: { delen: deel, kopie, aandacht, papier, uren: () => { st.maand = st.week.slice(0, 7); ctx.ga("uren"); } },
    klik(b) { const d = b.dataset; if (d.dienst) return dienstVenster(ctx, r, { d: r.diensten.find((x) => x.id === d.dienst) }); if (d.mens) return mensVenster(mens(Number(d.mens))); if (d.op) return dienstVenster(ctx, r, { wie: d.zet ? Number(d.zet) : null, dag: d.op }); } };
}
