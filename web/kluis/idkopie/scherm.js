/**
 * Een veilige kopie van je identiteitsbewijs: gegevens zwart maken en een watermerk erin. Stap voor stap: kiezen, elke bladzijde
 * nakijken, voor wie, klaar. Adressen: #id-kopie, …/blad, …/voor en …/klaar.
 */
import { stam } from "../stam/scherm.js";
import { naamVan } from "../stam/schema.js";
import { naarWaarHetStaat, waarheen } from "../waarheen.js";
import { daarna } from "./daarna.js";
import { NAMEN, pasfoto, soortVan, vlak, voorstellen } from "./velden.js";

const MAX_BLADEN = 4, DOELEN = ["Hotel of vakantiehuis", "Huur van een woning", "Nieuwe werkgever", "Huur van een auto", "Telefoonabonnement"];
function maak(k) {
  const { main, $, esc, knop, icoon } = k, naar = (h = "") => k.naar(`id-kopie${h ? `/${h}` : ""}`); let werk = null, lezer = null, ronde = 0;
  const kop = (t, rechts = "") => `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(t)}</h1>${rechts}</div>`;
  const leeg = () => { ronde++; lezer?.klaar(); for (const b of werk?.bladen ?? []) b.doek.width = b.doek.height = 0; werk = null; };

  function begin(fout = "") {
    const docs = stam(k, "identiteit").map((d) => ({ d, fotos: k.items().filter((f) => f.bij === d.id && f.kant).sort((a, b) => (a.kant === "achter") - (b.kant === "achter")) })).filter((x) => x.fotos.length);
    main.innerHTML = `${kop("Kopie van ID-bewijs")}<p class="muted">Maak onleesbaar wat een ander niet nodig heeft, en zet erop voor wie de kopie is.</p><ul class="lijst">${docs.slice(0, 5).map(({ d, fotos }) => `<li><button type="button" class="regel" data-doc="${d.id}"><span class="tegel">${icoon("kaartje")}</span><span><b>${esc(naamVan(d, k.item))}</b><small>${fotos.length === 1 ? "1 foto in je kluis" : `${fotos.length} foto’s in je kluis`}</small></span></button></li>`).join("")}
      ${k.inApp ? `<li><button type="button" class="regel" id="camera"><span class="tegel">${icoon("camera")}</span><span><b>Foto maken</b></span></button></li>` : ""}<li><button type="button" class="regel" id="kiesfoto"><span class="tegel">${icoon("foto")}</span><span><b>Foto’s of pdf kiezen</b><small>Voorkant en achterkant samen kan ook</small></span></button></li></ul><p class="fout" id="zeg" role="status">${esc(fout)}</p>`;
    $("#terug").onclick = () => k.naar(daarna.af()); const kies = async (o) => { const f = await k.kiesBestand(o); if (f.length) laad(f, ""); };
    if ($("#camera")) $("#camera").onclick = () => kies({ soorten: "image/*", camera: true }); $("#kiesfoto").onclick = () => kies({ soorten: "image/*,application/pdf", meer: true });
    main.querySelectorAll("[data-doc]").forEach((b) => (b.onclick = async () => { const { d, fotos } = docs.find((x) => x.d.id === b.dataset.doc); $("#zeg").textContent = "Openen…"; try { laad(await Promise.all(fotos.map((f) => k.haal(f))), d.velden.documentsoort, fotos.map((f) => f.kant)); } catch (err) { begin(err.message); } }));
  }

  /** Bladzijden klaarzetten en vlakken voorstellen. */
  async function laad(bestanden, soort, kanten = []) {
    leeg(); const mijn = ronde; main.innerHTML = `${kop("Kopie van ID-bewijs")}<div class="kaart"><span class="tegel">${icoon("scan")}</span><p id="stand" role="status">De gegevens worden opgezocht. Dit kan een halve minuut duren.</p><progress max="100" value="5"></progress></div>`; $("#terug").onclick = () => { leeg(); begin(); };
    try {
      lezer = await import("../ocr/lezer.js"); const bladen = [];
      for (const [i, f] of bestanden.entries()) { const kant = kanten[i]; if (f.type === "application/pdf") for (const doek of await uitPdf(f)) bladen.push({ doek, kant }); else bladen.push({ doek: await lezer.doekVan(f, 2400), kant }); }
      if (bladen.length > MAX_BLADEN) throw new Error(`Kies hooguit ${MAX_BLADEN} bladzijden`); let klaar = 0;
      for (const b of bladen) {
        b.vlakken = []; k.actief();
        try {
          const s = await lezer.strook(lezer.grijsVan(b.doek)), houvast = s?.houvast ? s : null; if (houvast?.kwart) b.doek = lezer.draaiDoek(b.doek, houvast.kwart);
          const g = lezer.grijsVan(b.doek), nog = houvast?.kwart ? await lezer.strook(g) : houvast, st = nog?.houvast && !nog.kwart ? { vlak: nog.vlak, vorm: nog.vorm.naam } : null, regels = await lezer.tekst(g, { verdeeld: true }), wat = soort || soortVan(regels);
          b.vlakken = voorstellen(regels, g.w / g.h, st); const p = b.kant === "achter" ? null : pasfoto(wat, g.w / g.h, st); if (p) b.vlakken.push(p);
        } catch (err) { if (mijn !== ronde) return; b.gemist = true; }
        if (mijn !== ronde) return; const p = $("progress"); if (p) p.value = 5 + (++klaar / bladen.length) * 95;
      }
      lezer.klaar(); werk = { bladen, nu: 0, voor: daarna.nu()?.voor ?? "", doel: daarna.nu()?.doel ?? "", merk: "" }; naar("blad");
    } catch (err) { if (mijn === ronde) { leeg(); begin(err.message); } }
  }
  async function uitPdf(f) {
    const { openPdf } = await import("../formulier/blad.js"), doc = await openPdf(new Uint8Array(await f.arrayBuffer())), uit = []; if (doc.numPages > MAX_BLADEN) throw new Error(`Kies een pdf van hooguit ${MAX_BLADEN} bladzijden`);
    for (let n = 1; n <= doc.numPages; n++) { const p = await doc.getPage(n), een = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: 2200 / Math.max(een.width, een.height) }), c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height; await p.render({ canvasContext: c.getContext("2d", { willReadFrequently: true }), viewport: vp }).promise; uit.push(c); }
    doc.destroy?.(); return uit;
  }

  /** Eén bladzijde nakijken: slepen op een lege plek maakt een vlak, een vlak kun je verslepen, groter maken en weghalen. */
  function blad() {
    if (!werk) return naar(); const b = werk.bladen[werk.nu], laatste = werk.nu === werk.bladen.length - 1; let gekozen = null;
    main.innerHTML = `${kop(werk.bladen.length > 1 ? `Blad ${werk.nu + 1} van ${werk.bladen.length}` : "Wat maak je zwart?", knop("draai", "draai", "Kwartslag draaien"))}<p class="muted">Sleep over wat ook weg moet. Tik op een vlak om het te verplaatsen of weg te halen.${b.vlakken.some((v) => v.geschat) ? " De plek van de pasfoto is geschat." : ""}</p>
      <div class="vel id"><div class="papier"></div></div><div class="onder"><button type="button" id="weg" disabled>${icoon("prullenbak")}Vlak weg</button><button type="button" class="primary" id="goed">Dit klopt</button></div>`;
    const papier = $(".papier"), vel = $(".vel"), beeld = document.createElement("canvas"); papier.append(beeld);
    const maat = () => { const s = Math.min(vel.clientWidth / b.doek.width, vel.clientHeight / b.doek.height), d = Math.min(devicePixelRatio || 1, 2); papier.style.width = `${b.doek.width * s}px`; papier.style.height = `${b.doek.height * s}px`; beeld.width = b.doek.width * s * d; beeld.height = b.doek.height * s * d; beeld.getContext("2d").drawImage(b.doek, 0, 0, beeld.width, beeld.height); };
    const teken = () => { papier.querySelectorAll(".zwart").forEach((e) => e.remove()); papier.insertAdjacentHTML("beforeend", b.vlakken.map((v, i) => `<div class="zwart ${v === gekozen ? "nu" : ""}" data-i="${i}" role="img" aria-label="${esc(NAMEN[v.soort])}" style="left:${v.x * 100}%;top:${v.y * 100}%;width:${v.b * 100}%;height:${v.h * 100}%"><span>${esc(NAMEN[v.soort])}</span>${v === gekozen ? "<i></i>" : ""}</div>`).join("")); $("#weg").disabled = !gekozen; };
    maat(); teken(); const punt = (e) => { const r = papier.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]; }; let sleep = null;
    papier.onpointerdown = (e) => {
      e.preventDefault(); papier.setPointerCapture(e.pointerId); const p = punt(e), el = e.target.closest(".zwart"), v = el && b.vlakken[el.dataset.i];
      if (v) { sleep = { v, p, was: { ...v }, wat: e.target.tagName === "I" ? "maat" : "plek" }; gekozen = v; } else { sleep = { v: null, p, wat: "nieuw" }; gekozen = null; } teken();
    };
    papier.onpointermove = (e) => {
      if (!sleep) return; const [x, y] = punt(e), [a, c] = sleep.p, { v, was } = sleep;
      if (sleep.wat === "nieuw") { if (!v && Math.hypot(x - a, y - c) < 0.015) return; const n = vlak("zelf", Math.min(a, x), Math.min(c, y), Math.max(a, x), Math.max(c, y)); if (v) Object.assign(v, n); else { sleep.v = gekozen = n; b.vlakken.push(n); } }
      else if (sleep.wat === "plek") { v.x = Math.max(0, Math.min(1 - was.b, was.x + x - a)); v.y = Math.max(0, Math.min(1 - was.h, was.y + y - c)); } else { v.b = Math.max(0.015, Math.min(1 - was.x, was.b + x - a)); v.h = Math.max(0.015, Math.min(1 - was.y, was.h + y - c)); }
      if (sleep.v) delete sleep.v.geschat; teken();
    };
    papier.onpointerup = papier.onpointercancel = () => { sleep = null; };
    $("#weg").onclick = () => { b.vlakken = b.vlakken.filter((v) => v !== gekozen); gekozen = null; teken(); };
    $("#draai").onclick = async () => { const { draaiDoek } = await import("../ocr/lezer.js"); b.doek = draaiDoek(b.doek, 1); b.vlakken = b.vlakken.map((v) => ({ ...v, x: 1 - v.y - v.h, y: v.x, b: v.h, h: v.b })); gekozen = null; maat(); teken(); };
    $("#goed").onclick = () => { if (laatste) return naar("voor"); werk.nu++; blad(); }; $("#terug").onclick = () => { if (werk.nu) { werk.nu--; blad(); } else { leeg(); naar(); } };
  }

  function voor() {
    if (!werk) return naar(); const bekend = [...stam(k, "organisatie").map((o) => naamVan(o)), ...stam(k, "reis").map((r) => r.velden.accommodatie)].filter(Boolean);
    main.innerHTML = `${kop("Voor wie is de kopie?")}<form class="invul" novalidate><label>Ontvanger<input name="voor" required maxlength="60" list="bekend" autocomplete="off" value="${esc(werk.voor)}"></label><datalist id="bekend">${bekend.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
      <label>Waarvoor<input name="doel" maxlength="60" autocomplete="off" value="${esc(werk.doel)}"></label><div class="chips wrap">${DOELEN.map((d) => `<button type="button" data-geen-icoon data-doel>${d}</button>`).join("")}</div><p class="muted">Dit komt schuin over de hele kopie te staan, met de datum van vandaag. Zo kan niemand hem ergens anders voor gebruiken zonder dat het opvalt.</p><p class="fout" role="alert"></p><div class="onder"><button class="primary">Kopie bekijken</button></div></form>`;
    $("#terug").onclick = () => { werk.nu = werk.bladen.length - 1; naar("blad"); }; main.querySelectorAll("[data-doel]").forEach((b) => (b.onclick = () => { $("[name=doel]").value = b.textContent; }));
    k.formulier($("form"), async (e) => {
      werk.voor = e.voor.value.trim(); werk.doel = e.doel.value.trim(); if (!werk.voor) throw new Error("Vul in voor wie de kopie is");
      werk.merk = ["Kopie voor", werk.voor, werk.doel ? `(${werk.doel})` : "", new Date().toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" })].filter(Boolean).join(" "); naar("klaar");
    });
  }

  async function klaar() {
    if (!werk?.merk) return naar(); const w = werk, { maakPdf, tekenKopie } = await import("./maken.js"), doeken = w.bladen.map((b) => tekenKopie(b.doek, b.vlakken, w.merk)), bestand = `ID-kopie ${w.voor}`.replace(/[\\/:*?"<>|]/g, " ");
    main.innerHTML = `${kop("Zo ziet de kopie eruit")}<div class="vel kopie"></div><p class="fout" id="zeg" role="status"></p><div class="onder"><button type="button" class="primary" id="bewaar">${daarna.nu() ? "In je kluis" : "Bewaren"}</button></div>`; $(".kopie").append(...doeken); $("#terug").onclick = () => naar("voor");
    // Vraagt een ander onderdeel om deze kopie, dan heeft dat hem in de kluis nodig. Anders kies je zelf.
    $("#bewaar").onclick = async (e) => {
      const b = e.currentTarget; if (!daarna.nu()) { const r = await waarheen(k, { titel: "Kopie klaar", naam: bestand, soort: "idkopie", sluit: "Terug naar de kopie", maak: () => maakPdf(doeken) }); if (r) { leeg(); naarWaarHetStaat(k, r); } return; }
      b.disabled = true; try { const i = await k.bewaarBestand(await maakPdf(doeken), `${bestand}.pdf`); leeg(); k.naar(daarna.af(i)); } catch (err) { if ($("#zeg")) { $("#zeg").textContent = err.message; b.disabled = false; } }
    };
  }
  return { toon: ([a]) => (a === "blad" ? blad() : a === "voor" ? voor() : a === "klaar" ? klaar() : begin()), weg: () => { lezer?.klaar(); }, dicht() { daarna.af(); leeg(); } };
}
export const deel = { id: "id-kopie", naam: "ID-kopie", icoon: "kaartje", onderdeel: "id-kopie", maak };
