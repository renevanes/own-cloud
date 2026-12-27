/**
 * Reisverzoek: iemand mailt je een toestemming voor reizen met een kind. Hier vul je jouw deel in met je stamgegevens, zet je
 * handtekening erop en zet je het antwoord klaar bij Concepten. Tot je op "Klaarzetten" tikt gaat er niets uit de kluis.
 * Adressen: #reisverzoek, …/invullen en …/nakijken.
 */
import { api } from "../brug.js";
import { ingevuld, openPdf } from "../formulier/blad.js";
import { bewaard, teken } from "../formulier/handtekening.js";
import { datumVoor } from "../formulier/velden.js";
import { daarna } from "../idkopie/daarna.js";
import { ik, stam } from "../stam/scherm.js";
import { waarheen } from "../waarheen.js";
import { naamVan } from "../stam/schema.js";
import { lees, plekVoor, veldenVoor } from "./blad.js";

const vandaag = () => new Date().toLocaleDateString("sv-SE");
const base64 = (bytes) => new Promise((ja, nee) => { const l = new FileReader(); l.onload = () => ja(l.result.split(",")[1]); l.onerror = () => nee(new Error("De bijlage kon niet worden gelezen")); l.readAsDataURL(new Blob([bytes])); });

function maak(k) {
  const { main, $, esc, knop, icoon } = k, naar = (h = "") => k.naar(`reisverzoek${h ? `/${h}` : ""}`), kop = (t) => `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(t)}</h1></div>`;
  /** Het verzoek waar je mee bezig bent; blijft staan zolang de kluis open is. */
  let werk = null, ronde = 0;
  const leeg = () => { ronde++; werk?.doc.destroy?.(); werk = null; };
  const naam = (i) => naamVan(i, k.item), kopieen = () => k.items().filter((i) => i.soort === "bestand" && !i.bij && /^ID-kopie.*\.pdf$/i.test(i.naam)).sort((a, b) => b.gewijzigd - a.gewijzigd);
  const documenten = (p) => stam(k, "identiteit").filter((d) => d.velden.persoon === p.id && d.velden.documentsoort !== "rijbewijs" && d.velden.document).sort((a, b) => (b.velden.geldig ?? "").localeCompare(a.velden.geldig ?? ""));

  async function begin(fout = "") {
    const mijn = ++ronde; main.innerHTML = `${kop("Reisverzoek")}<p class="muted">Kreeg je een mail met een toestemming voor reizen met een kind? Vul hem hier in en zet je antwoord klaar.</p><ul class="lijst" id="lijst"></ul><p id="zeg" class="${fout ? "fout" : "bezig"}" role="status">${esc(fout || "Zoeken in je mail…")}</p>`; $("#terug").onclick = () => k.naar("");
    let items; try { ({ items } = await api("GET", "/api/kluis/reisverzoek")); } catch (err) { if (mijn === ronde) { $("#zeg").className = "fout"; $("#zeg").textContent = err.message; } return; }
    if (mijn !== ronde) return; if (!fout) { $("#zeg").hidden = items.length > 0; $("#zeg").textContent = items.length ? "" : "Geen verzoek gevonden in je mail van de laatste 60 dagen."; }
    $("#lijst").innerHTML = items.slice(0, 6).map((r, i) => `<li><button type="button" class="regel" data-i="${i}"><span class="tegel">${icoon("wereld")}</span><span><b>${esc(r.van)}</b><small>${esc(r.naam)}, ${esc(k.dag(r.op))}</small>${r.concept ? "<small>Antwoord staat klaar bij Concepten</small>" : ""}</span></button></li>`).join("");
    main.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => open(items[b.dataset.i])));
  }
  async function open(verzoek) {
    if (werk?.verzoek.pdf === verzoek.pdf) return naar("invullen");
    leeg(); const mijn = ronde; $("#zeg").hidden = false; $("#zeg").className = "bezig"; $("#zeg").textContent = "Openen…";
    try {
      const bytes = await api("GET", `/api/kluis/reisverzoek/pdf/${verzoek.pdf}`), gelezen = await lees(bytes); if (mijn !== ronde) return gelezen.doc.destroy?.();
      werk = { verzoek, bytes, ...gelezen, kopie: "", keuze: {} }; naar("invullen");
    } catch (err) { if (mijn === ronde) begin(err.message); }
  }

  function invullen() {
    if (!werk) return naar(); const p = ik(k), w = werk, q = w.keuze;
    if (!p) { main.innerHTML = `${kop("Reisverzoek")}<div class="kaart"><span class="tegel">${icoon("personen")}</span><p>Zet eerst jezelf bij Stamgegevens. Daarna is dit formulier zo ingevuld.</p><a class="btn primary" href="#stamgegevens">Naar Stamgegevens</a></div>`; $("#terug").onclick = () => naar(); return; }
    const docs = documenten(p), rol = q.rol ?? plekVoor(w.gevuld, p.velden.naam), wie = (n) => w.gevuld.get(`gever${n}-naam`), hand = bewaard(k), lijst = kopieen();
    main.innerHTML = `${kop(w.verzoek.van)}<form class="invul" novalidate>${w.past ? "" : `<p class="bezig let-op">${icoon("let-op")}Dit is een scan of een andere uitgave van het formulier. Kijk straks goed na of alles op de juiste plek staat.</p>`}
      <label>Jij geeft toestemming als<select name="rol">${[["gever1", "Eerste persoon (links)", 1], ["gever2", "Tweede persoon (rechts)", 2]].map(([id, n, nr]) => `<option value="${id}" ${id === rol ? "selected" : ""}>${n}${wie(nr) ? `: ${esc(wie(nr))}` : ""}</option>`).join("")}</select></label>
      <label>Je paspoort of ID-kaart<select name="document">${docs.map((d) => `<option value="${d.id}" ${d.id === q.document ? "selected" : ""}>${esc(naam(d))}</option>`).join("")}<option value="" ${q.document === "" ? "selected" : ""}>Niet invullen</option></select></label>
      <div class="rij"><label class="grow">Datum<input type="date" name="datum" required value="${esc(q.datum ?? vandaag())}"></label><label class="grow">Plaats<input name="plaats" required maxlength="80" autocomplete="off" value="${esc(q.plaats ?? p.velden.plaats ?? "")}"></label></div>
      <label>Kopie van je ID-bewijs erbij<select name="kopie"><option value="">Geen kopie</option>${lijst.map((i) => `<option value="${i.id}" ${i.id === w.kopie ? "selected" : ""}>${esc(i.naam)}</option>`).join("")}</select></label>
      <button type="button" class="link" id="nieuw">Veilige kopie maken</button><button type="button" class="link" id="hand">${hand ? "Handtekening opnieuw tekenen" : "Handtekening tekenen"}</button>
      <p class="fout" role="alert"></p><div class="onder"><button class="primary">Vul in</button></div></form>`;
    const f = $("form"), e = f.elements, onthoud = () => { w.keuze = { rol: e.rol.value, document: e.document.value, datum: e.datum.value, plaats: e.plaats.value.trim() }; w.kopie = e.kopie.value; };
    $("#terug").onclick = () => { onthoud(); naar(); };
    $("#hand").onclick = async () => { onthoud(); await teken(k); if (location.hash === "#reisverzoek/invullen") invullen(); };
    $("#nieuw").onclick = () => { onthoud(); daarna.zet({ voor: w.verzoek.van, doel: "Toestemming reis", terug: "reisverzoek/invullen", klaar: (i) => { if (werk === w) w.kopie = i.id; } }); k.naar("id-kopie"); };
    k.formulier(f, async () => {
      onthoud(); if (!w.keuze.datum || !w.keuze.plaats) throw new Error("Vul de datum en de plaats in");
      const beeld = bewaard(k)?.beeld ?? await teken(k); if (!beeld) throw new Error("Zet eerst je handtekening");
      const velden = veldenVoor(w.keuze.rol, w.gevuld, { persoon: p, document: k.item(w.keuze.document), datum: datumVoor(w.keuze.datum), plaats: w.keuze.plaats, handtekening: beeld, vandaag: vandaag() });
      w.uit = await ingevuld(w.bytes, w.doc, velden, true); naar("nakijken");
    });
  }

  async function nakijken() {
    if (!werk?.uit) return naar(); const w = werk, mijn = ++ronde;
    main.innerHTML = `${kop("Klopt het zo?")}<div class="vel kopie" id="bladen"></div><p class="fout" id="zeg" role="alert"></p><div class="onder"><button type="button" id="bewaar">Bewaren</button><button type="button" class="primary" id="goed">Klopt, verder</button></div>`;
    $("#terug").onclick = () => naar("invullen"); $("#goed").onclick = () => klaarzetten(w);
    $("#bewaar").onclick = async (e) => {
      const b = e.currentTarget, r = await waarheen(k, { titel: "Formulier bewaren", naam: bestand(w).slice(0, -4), soort: "formulier", sluit: "Terug", maak: async () => new Blob([w.uit], { type: "application/pdf" }) }); if (r && mijn === ronde) { b.disabled = true; b.textContent = r.waar === "kluis" ? "Staat in je Kluis" : "Staat in Bestanden"; }
    };
    try {
      const doc = await openPdf(w.uit);
      for (let n = 1; n <= Math.min(doc.numPages, 4) && mijn === ronde; n++) { const p = await doc.getPage(n), een = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: 1400 / een.width }), c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height; await p.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise; if (mijn === ronde) $("#bladen").append(c); }
      doc.destroy?.();
    } catch (err) { if (mijn === ronde) $("#zeg").textContent = err.message; }
  }
  const bestand = (w) => `${w.verzoek.naam.replace(/\.pdf$/i, "")} ingevuld.pdf`;

  /** De laatste stap: wat eruit gaat en naar wie staat er letterlijk bij, en pas na de knop gaat het naar de cloud. */
  function klaarzetten(w) {
    const p = ik(k), kopie = k.item(w.kopie), groet = p?.velden.roepnaam || p?.velden.voornamen || "", tekst = kopie ? `Hallo,\n\nHierbij het ingevulde en ondertekende formulier, met een kopie van mijn identiteitsbewijs.\n\nGroeten,\n${groet}` : `Hallo,\n\nHierbij het ingevulde en ondertekende formulier.\n\nGroeten,\n${groet}`;
    k.venster(`<form><h2>Antwoord klaarzetten</h2><p>Dit gaat uit je kluis naar Concepten bij Mail:</p><ul><li>${esc(bestand(w))}</li>${kopie ? `<li>${esc(kopie.naam)}</li>` : ""}</ul><p class="muted">Het antwoord is voor <b>${esc(w.verzoek.adres)}</b>. Er wordt nog niets verstuurd: dat doe je zelf in Mail.</p>
      <label>Tekst<textarea name="tekst" rows="7" maxlength="20000">${esc(tekst)}</textarea></label><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Terug</button><button class="primary grow">Klaarzetten</button></div></form>`);
    k.formulier($("form", k.dialoog), async (e) => {
      const bijlagen = [{ naam: bestand(w), base64: await base64(w.uit) }]; if (kopie) bijlagen.push({ naam: kopie.naam, base64: await base64(new Uint8Array(await (await k.haal(kopie)).arrayBuffer())) });
      await api("POST", `/api/kluis/reisverzoek/${w.verzoek.mail}/antwoord`, { tekst: e.tekst.value, bijlagen });
      k.sluitVenster(); if (werk === w) leeg(); addEventListener("hashchange", () => setTimeout(() => { if (k.isOpen()) klaar(w.verzoek.van); }, 50), { once: true }); naar("klaar");
    });
  }
  function klaar(van = "") {
    main.innerHTML = `${kop("Reisverzoek")}<div class="kaart"><span class="tegel">${icoon("vink")}</span><p>${van ? `Je antwoord aan ${esc(van)} staat klaar.` : "Je antwoord staat klaar."} Kijk het na bij Concepten in Mail en verstuur het daar.</p><button type="button" class="primary" id="af">Klaar</button></div>`; $("#terug").onclick = $("#af").onclick = () => naar();
  }
  return { toon: ([a]) => (a === "invullen" ? invullen() : a === "nakijken" ? nakijken() : a === "klaar" ? klaar() : begin()), weg: () => { ronde++; }, dicht: leeg };
}
export const deel = { id: "reisverzoek", naam: "Reisverzoek", icoon: "wereld", onderdeel: "reisverzoek", maak };
