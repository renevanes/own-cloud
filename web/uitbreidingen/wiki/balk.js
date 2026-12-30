import { icoon } from "/shared/iconen.js";
import { CODE, CURSIEF, DOOR, goedAdres, maakLos, VET } from "/shared/wikitekst.js";
import { titelVan } from "./woorden.js";

/** De knoppen bij het schrijven, en de vensters om iets in te voegen of ernaar te verwijzen. */
const SOORT = [["tekst", "Tekst"], ["kop1", "Grote kop"], ["kop2", "Kop"], ["kop3", "Kleine kop"], ["code", "Code"]], VAK = [["citaat", "Citaat"], ["info", "Uitleg"], ["let", "Let op"], ["goed", "Goed om te weten"]];
/** Waar je naar kunt verwijzen als je zoekt (src/wiki/dingen.ts en wat zich daar aanmeldt). */
const NAAR = new Set(["wiki", "taken", "notities", "bestanden", "tickets"]);

/** `op` = { veld(): het schrijfvak, bestanden(files), pagina(): de open pagina, naarPagina(titel): maakt een nieuwe pagina, kent(adres, ding) }. */
export function maakBalk(root, kit, vensters, op) {
  const { api, esc } = kit, veld = op.veld, knop = (id, ic, naam, toets = "") => `<button type="button" class="ghost icoonknop" data-b="${id}" aria-label="${naam}" title="${toets ? `${naam} (${toets})` : naam}">${icoon(ic)}</button>`;
  root.innerHTML = `<div class="wiki-bij" role="toolbar" aria-label="Bij wat je koos" hidden></div><div class="wiki-knoppen" role="toolbar" aria-label="Opmaak">
    <button type="button" class="ghost wiki-plus" data-b="invoegen" aria-label="Iets invoegen" title="Iets invoegen (/)">${icoon("plus")}</button><select class="wiki-soort" aria-label="Soort tekst"><optgroup label="Tekst">${SOORT.map(([w, n]) => `<option value="${w}">${n}</option>`).join("")}</optgroup><optgroup label="In een vak">${VAK.map(([w, n]) => `<option value="v-${w}">${n}</option>`).join("")}</optgroup></select>
    <span class="wiki-groep">${knop("vet", "vet", "Vet", "Ctrl B")}${knop("cursief", "cursief", "Cursief", "Ctrl I")}${knop("door", "doorhalen", "Doorhalen", "Ctrl Shift X")}${knop("code", "code", "Code in de zin", "Ctrl E")}${knop("link", "link", "Link of verwijzing", "Ctrl K")}</span>
    <span class="wiki-groep">${knop("punt", "opsomming", "Lijst met punten")}${knop("nummer", "genummerd", "Lijst met cijfers")}${knop("vink", "taken", "Lijst om af te vinken")}${knop("uit", "uitspringen", "Een niveau terug", "Shift Tab")}${knop("in", "inspringen", "Een niveau dieper", "Tab")}</span>
    <span class="wiki-groep">${knop("terug", "terugdraai", "Ongedaan maken", "Ctrl Z")}</span></div>`;
  const bij = root.querySelector(".wiki-bij"), kies = root.querySelector(".wiki-soort"), $ = (id) => root.querySelector(`[data-b="${id}"]`); let stand = {}, wat = "";
  const MERK = { vet: VET, cursief: CURSIEF, door: DOOR, code: CODE }, druk = (id, aan) => { const k = $(id); if (k.getAttribute("aria-pressed") !== String(aan)) k.setAttribute("aria-pressed", String(aan)); };
  /** Wat er nu gekozen is: dan klopt wat de knoppen laten zien, en komt erbij wat je met een foto, tabel of link kunt doen. */
  function toon(k) {
    stand = k; for (const [id, bit] of Object.entries(MERK)) druk(id, !!(k.merk & bit)); for (const id of ["punt", "nummer", "vink"]) druk(id, k.soort === id); const lijst = /^(punt|nummer|vink)$/.test(k.soort); for (const id of ["in", "uit"]) $(id).hidden = !lijst;
    kies.value = k.vak ? `v-${k.vak}` : SOORT.some(([w]) => w === k.soort) ? k.soort : "tekst"; kies.disabled = k.tabel || !!k.gekozen;
    const nieuw = k.gekozen ? `los-${k.gekozen.soort}-${k.gekozen.maat ?? ""}` : k.tabel ? "tabel" : k.link ? `link-${k.link.adres}` : ""; if (nieuw === wat) return; wat = nieuw; bij.hidden = !wat;
    const tekst = (id, ic, naam, aan) => `<button type="button" class="ghost" data-b="${id}"${aan === undefined ? "" : ` aria-pressed="${aan}"`}>${icoon(ic)}${naam}</button>`;
    bij.innerHTML = k.gekozen ? `${k.gekozen.soort === "beeld" ? `${tekst("onderschrift", "schrijf", "Onderschrift")}${[["klein", "Klein"], ["", "Gewoon"], ["breed", "Breed"]].map(([m, n]) => `<button type="button" class="ghost" data-maat="${m}" aria-pressed="${k.gekozen.maat === m}">${n}</button>`).join("")}` : ""}${knop("op", "omhoog", "Een plek omhoog")}${tekst("los-weg", "prullenbak", "Weghalen")}`
      : k.tabel ? `${tekst("t-rij-erbij", "plus", "Rij")}${tekst("t-kolom-erbij", "plus", "Kolom")}${tekst("t-rij-weg", "min", "Rij weg")}${tekst("t-kolom-weg", "min", "Kolom weg")}${tekst("t-kop", "tabel", "Koprij")}${tekst("t-weg", "prullenbak", "Tabel weg")}`
      : k.link ? `<span class="wiki-adres">${esc(k.link.adres.replace(/^https?:\/\//, ""))}</span>${tekst("link", "schrijf", "Wijzigen")}${tekst("link-weg", "los", "Link weg")}` : "";
  }
  // Een knop pakt de cursor niet af: het toetsenbord van je telefoon blijft open.
  root.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); }); root.addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  root.addEventListener("click", (e) => {
    const k = e.target.closest("button"), v = veld(), id = k?.dataset.b; if (!k) return; if (k.dataset.maat !== undefined) return v.foto({ maat: k.dataset.maat });
    if (MERK[id]) v.merk(MERK[id]); else if (/^(punt|nummer|vink)$/.test(id)) v.soort(id); else if (id === "in" || id === "uit") v.dieper(id === "in" ? 1 : -1); else if (id === "terug") v.terug(); else if (id === "op") v.schuif(-1); else if (id === "los-weg") v.foto(null); else if (id === "link-weg") v.link(""); else if (id?.startsWith("t-")) v.tabel(id.slice(2)); else return doe(id);
    if (!v.heeft()) v.focus();
  });
  kies.onchange = () => {
    const v = veld(), w = kies.value;
    if (w.startsWith("v-")) { if (stand.soort === "code") v.soort("tekst"); if (stand.vak !== w.slice(2)) v.vak(w.slice(2)); } else if (w !== "tekst") { if (stand.soort !== w) v.soort(w); } else { if (stand.vak) v.vak(stand.vak); else v.soort("tekst"); } v.focus();
  };

  // ───────── Invoegen ─────────

  const { dlg, kop, rij } = vensters, $d = (s) => dlg.querySelector(s);
  const terugNaarVeld = () => dlg.addEventListener("close", () => veld().focus(), { once: true });
  function invoegen() {
    vensters.open(`${kop("Invoegen")}<ul class="files-acts wiki-invoegen" data-geen-icoon>${rij("foto", "foto", "Foto")}${rij("bestand", "bijlage", "Bestand")}${rij("ding", "link", "Verwijzing", "Pagina, taak of bestand")}${rij("tabel", "tabel", "Tabel")}${rij("info", "info", "Vak met uitleg")}${rij("let", "let-op", "Vak met Let op")}${rij("streep", "streep", "Streep")}${rij("inhoud", "inhoud", "Inhoud", "Alle kopjes op een rij")}${rij("paginas", "wiki", "Pagina's hieronder")}${rij("code", "code", "Code")}</ul><p class="error" role="alert"></p>`);
    const v = veld(); v.slik("/"); const klaar = (f) => () => { terugNaarVeld(); dlg.close(); f(); };
    vensters.knoppen({ foto: () => { dlg.close(); bestand("image/*"); }, bestand: () => { dlg.close(); bestand(""); }, ding: () => link(true), tabel: klaar(() => v.tabel("nieuw")), info: klaar(() => v.vak("info")), let: klaar(() => v.vak("let")), streep: klaar(() => v.zet(["---"])), inhoud: klaar(() => v.zet(["{inhoud}"])), paginas: klaar(() => v.zet(["{paginas}"])), code: klaar(() => v.soort("code")) });
  }
  function bestand(soorten) { const i = document.createElement("input"); i.type = "file"; i.multiple = true; i.accept = soorten; i.onchange = () => op.bestanden([...i.files]); i.click(); }
  function onderschrift() {
    const nu = stand.gekozen; if (nu?.soort !== "beeld") return; vensters.open(`<form>${kop("Onderschrift")}<label>Wat er op de foto staat<input name="onder" maxlength="300" autocomplete="off" value="${esc(nu.onder)}" placeholder="Bijvoorbeeld De hoofdkraan zit links van de meter"></label><p class="muted">Wie de foto niet kan zien, krijgt deze zin voorgelezen.</p>${vensters.voet("Opslaan")}</form>`);
    terugNaarVeld(); vensters.formulier((v) => { const t = v.onder.value.trim(); dlg.close(); veld().foto({ onder: t }); });
  }

  // ───────── Een link of een verwijzing ─────────

  /** Eén veld voor alles: zoek iets in je cloud, of plak het adres van een website. */
  function link(alleenDing = false) {
    const v = veld(); v.slik("[["); const nu = stand.link, gekozen = v.gekozenTekst(), p = op.pagina(); let items = [], beurt = 0, timer;
    vensters.open(`<form>${kop(nu ? "Link wijzigen" : "Link of verwijzing")}<label>Zoek in je cloud, of plak het adres van een website<input name="q" type="search" maxlength="2000" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(nu && nu.adres[0] !== "#" ? nu.adres : "")}" placeholder="Bijvoorbeeld Cv-ketel"></label>
      <label data-tekst>Tekst van de link<input name="tekst" maxlength="1000" autocomplete="off" value="${esc(nu?.tekst ?? gekozen)}" placeholder="Bijvoorbeeld de handleiding"></label><ul class="files-acts wiki-vind" aria-live="polite" data-geen-icoon></ul><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary" data-geen-icoon hidden>Link maken</button></div></form>`);
    terugNaarVeld(); const f = $d("form").elements, lijst = $d(".wiki-vind"), maken = $d("form .primary"); f.q.focus(); f.q.select();
    const adres = () => { const t = f.q.value.trim(); return /^(https?:\/\/|mailto:|tel:)\S+$/i.test(t) && goedAdres(t) ? t : /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(t) ? `mailto:${t}` : /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(t) ? `https://${t}` : ""; };
    const zet = (d) => { dlg.close(); op.kent(d.naar, { titel: d.titel, icoon: d.icoon, naar: d.naar }); if (gekozen || nu) v.link(d.naar, nu && f.tekst.value.trim() !== nu.tekst ? f.tekst.value.trim() : undefined); else v.ding(maakLos(d.naar, d.titel)); };
    function teken() {
      const a = adres(), q = f.q.value.trim(); maken.hidden = !a; $d("[data-tekst]").hidden = !a; lijst.hidden = !!a; if (a) return;
      lijst.innerHTML = `${items.map((d, i) => `<li><button type="button" class="meer-row" data-i="${i}">${icoon(d.icoon)}<span class="grow">${esc(d.titel)}${d.sub ? `<small>${esc(d.sub)}</small>` : ""}</span></button></li>`).join("")}${q.length > 1 && !items.some((d) => d.icoon === "wiki" && d.titel.toLowerCase() === q.toLowerCase()) ? `<li><button type="button" class="meer-row" data-nieuw>${icoon("plus")}<span class="grow">${esc(`Nieuwe pagina: ${q}`)}<small>Komt onder deze pagina</small></span></button></li>` : ""}`;
    }
    async function zoek() {
      const mijn = ++beurt, q = f.q.value.trim(); if (adres()) return teken(); let uit = [];
      try {
        if (q.length < 2) uit = ((await api("/api/wiki")).net ?? []).filter((x) => x.id !== p.id).slice(0, 5).map((x) => ({ titel: titelVan(x), icoon: "wiki", naar: `#deel/wiki/${x.id}` }));
        else for (const g of (await api(`/api/zoeken?${new URLSearchParams({ q, aantal: 4 })}`)).groepen) if (NAAR.has(g.soort)) uit.push(...g.items.filter((x) => !(g.soort === "wiki" && String(x.id) === String(p.id))).map((x) => ({ titel: x.titel, sub: x.sub || g.titel, icoon: g.soort === "taken" ? "taken" : g.icoon, naar: x.naar ?? `#${g.soort}/${x.id}`, wiki: g.soort === "wiki" })));
      } catch (err) { if (mijn === beurt) { items = []; teken(); vensters.mis(err); } return; }
      if (mijn !== beurt) return; items = uit.sort((x, y) => !!y.wiki - !!x.wiki).slice(0, 7); teken();
    }
    f.q.oninput = () => { clearTimeout(timer); $d(".error").textContent = ""; teken(); timer = setTimeout(zoek, 250); }; teken(); void zoek(); if (alleenDing) $d("[data-tekst]").hidden = true;
    lijst.onclick = (e) => { const k = e.target.closest("button"); if (!k) return; if (k.dataset.i) return zet(items[k.dataset.i]); void vensters.doe(k, async () => { const n = await op.naarPagina(f.q.value.trim()); zet({ naar: `#deel/wiki/${n.id}`, titel: titelVan(n), icoon: "wiki" }); }); };
    $d("form").onsubmit = (e) => { e.preventDefault(); const a = adres(); if (!a) { const k = lijst.querySelector("button"); return k?.click(); } const t = f.tekst.value.trim(); dlg.close(); v.link(a, t || undefined); };
  }

  function doe(wat2, ...a) { if (wat2 === "invoegen") invoegen(); else if (wat2 === "link" || wat2 === "zoeklink") link(wat2 === "zoeklink"); else if (wat2 === "onderschrift") onderschrift(); }
  return { toon, doe };
}
