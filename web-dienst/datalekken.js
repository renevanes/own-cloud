/** Datalekken bijhouden en melden. */
import { $, $$, busy, can, confirmDlg, dateInput, day, dt, esc, formObj, root, toast } from "./basis.js";
import { icoon } from "./iconen.js";
import { counts, renderNav, rerender } from "./navigatie.js";
import { api } from "./sessie.js";

export async function datalekken() {
  const { incidenten: rows } = await api("/v1/admin/incidenten");
  counts.incidenten = rows.filter((i) => i.status === "open").length;
  renderNav("datalekken");
  let klanten = [];
  if (can("customers.read")) klanten = (await api("/v1/admin/customers?status=ready,payment_problem,provisioning,suspended&limit=500")).orders;
  root.innerHTML = `<h1>Datalekken</h1><p class="lead">Leg elk datalek vast, ook als je het niet hoeft te melden. Hier staat wat je voor wanneer moet doen.</p>
    <details class="panel"><summary><b>Nieuw datalek of oefening</b></summary><form class="fields" id="f" style="margin-top:12px">
      <label>Titel<input name="titel" required maxlength="140"></label>
      <label>Wat is er gebeurd?<textarea name="wat" required minlength="10" maxlength="5000"></textarea></label>
      <label>Ontdekt op<input type="datetime-local" name="ontdekt" value="${dateInput(Date.now())}" required></label>
      <label>Ligt het aan de app of de software zelf?<select name="software"><option value="">Nee</option><option value="lek">Ja, iemand misbruikt een fout erin</option><option value="voorval">Ja, er ging iets ernstig mis bij het maken of uitgeven</option></select></label>
      <label class="check"><input type="checkbox" name="oefening"> Dit is een oefening; klanten krijgen niets</label>
      ${klanten.length ? `<label class="check"><input type="checkbox" name="sommige"> Alleen bepaalde klanten</label><div class="picklist" id="pick" hidden>${klanten.map((o) => `<label class="check"><input type="checkbox" name="order" value="${esc(o.id)}"> ${esc(o.domain)}</label>`).join("")}</div>` : ""}
      <div class="row"><button class="btn primary">Vastleggen</button></div></form></details>
    <ul class="list">${rows.map((i) => `<li><a href="#/datalek/${esc(i.id)}"><span class="title">${esc(i.titel)}</span><span class="sub">${dt(i.ontdektAt)}${i.oefening ? " · oefening" : ""}</span>
      <span class="end"><span class="chip ${i.status === "afgerond" ? "ok" : i.meldingen.some((m) => m.teLaat) ? "bad" : "warn"}">${i.status === "afgerond" ? "Afgerond" : i.meldingen.some((m) => m.teLaat) ? "Te laat" : "Loopt"}</span></span></a></li>`).join("") || `<li class="empty">Nog niets vastgelegd.</li>`}</ul>`;
  const f = $("#f"), s = f.elements.sommige;
  if (s) s.onchange = () => { $("#pick").hidden = !s.checked; };
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = formObj(f), body = { titel: v.titel, wat: v.wat, ontdektAt: new Date(v.ontdekt).getTime(), software: v.software || undefined, oefening: !!v.oefening };
    if (v.sommige) body.orderIds = $$("input[name=order]:checked", f).map((x) => x.value);
    busy(e.submitter, async () => { const i = await api("/v1/admin/incidenten", { body }); location.hash = `#/datalek/${i.id}`; });
  };
}

const NCSC = ["https://www.ncsc.nl/cra-meldformulier", "Naar het meldformulier van het NCSC"];
const MELDPUNT = { ap: ["https://www.autoriteitpersoonsgegevens.nl/", "Naar de Autoriteit Persoonsgegevens"], enisa: NCSC, aanvulling: NCSC, eindverslag: NCSC };
const MELDUITLEG = {
  klanten: "Schrijf wat er is gebeurd, om welke gegevens het gaat, wat jij doet en wat de klant zelf kan doen. Het bericht gaat per mail en staat in de app.",
  ap: "Nodig bij gegevens waar jij zelf over gaat, zoals namen, adressen en betalingen, tenzij er voor mensen geen risico is. Over de inhoud van een cloud beslist de klant.",
  enisa: "Geldt voor wie de app en de software uitbrengt. Verkoop je alleen, geef het dan door aan de maker en kies Niet nodig. Een korte melding is genoeg, ook als je nog niet alles weet.",
  aanvulling: "Zeg erbij wat je nu weet: hoe het werkt, hoe erg het is, en wat mensen zelf kunnen doen.",
  herstel: "Zodra de herstelde versie uit is, heb je veertien dagen voor het eindverslag. Zet het lek dan ook op de openbare pagina Veiligheid.",
  eindverslag: "Het hele verhaal: wat er gebeurde, hoe erg het was, wat de oorzaak is en wat je eraan deed.",
};
const NOOT = { klanten: "Bericht, of waarom het niet nodig is", herstel: "In welke versie is het opgelost, of waarom is er geen herstel?" };
/** Wat het NCSC wil weten (artikel 14, lid 2 en 4 van de Cyber Resilience Act), met wat we al weten ingevuld. */
function klaartekst(i, soort) {
  const lek = i.software === "lek", kop = [`Product: Eigen Cloud`, `Ontdekt op: ${dt(i.ontdektAt)}`, `Wat er gebeurde: ${i.wat}`];
  if (soort === "enisa") return [...kop, "In welke landen mensen het gebruiken: ", ...(lek ? [] : ["Is het met opzet gedaan, voor zover je weet: "])].join("\n");
  if (soort === "aanvulling") return [...kop, "Versies waar het in zit: ", ...(lek ? ["Hoe het lek werkt en hoe het misbruikt wordt: "] : ["Wat voor voorval het is, en je eerste oordeel over hoe erg het is: "]), "Wat je al deed: ", "Wat gebruikers zelf kunnen doen: ", "Hoe gevoelig deze melding is: "].join("\n");
  return [...kop, "Hoe ernstig het was en wat de gevolgen waren: ", ...(lek ? ["Wat je weet over wie het misbruikte: ", "In welke versie het is opgelost: "] : ["De oorzaak: ", "Wat je deed en nog doet om het te beperken: "])].join("\n");
}

export async function datalek(id) {
  const i = await api(`/v1/admin/incidenten/${encodeURIComponent(id)}`);
  const over = i.meldingen.filter((m) => !m.gedaan), m = over[0];
  root.innerHTML = `<p><a class="link" href="#/datalekken">${icoon("links", "klein")} Alle datalekken</a></p><h1>${esc(i.titel)}</h1>
    <p class="lead">Ontdekt op ${dt(i.ontdektAt)}${i.oefening ? " · oefening" : ""}</p><p>${esc(i.wat)}</p>
    <ul class="list">${i.meldingen.map((x) => `<li><div class="item"><span class="title">${esc(x.soortLabel)}</span><span class="sub">${x.gedaan ? `${dt(x.gedaan.at)} · ${esc(x.gedaan.note.slice(0, 160))}` : x.voor ? `Uiterlijk ${dt(x.voor)}` : x.soort === "herstel" ? "Zodra hij er is" : i.software === "lek" ? "Binnen veertien dagen nadat het herstel uit is" : "Binnen een maand na de aanvulling"}</span>
      <span class="end"><span class="chip ${x.gedaan ? "ok" : x.teLaat ? "bad" : "warn"}">${x.gedaan ? (x.gedaan.nodig ? "Gedaan" : "Niet nodig") : x.teLaat ? "Te laat" : "Te doen"}</span></span></div></li>`).join("")}</ul>
    ${i.status === "afgerond" ? `<div class="panel"><b>Afgerond op ${day(i.closedAt)}</b><p>${esc(i.maatregelen)}</p></div>`
      : m ? `<form class="panel fields" id="mf"><b>${esc(m.soortLabel)}</b><p class="hint">${esc(MELDUITLEG[m.soort])}</p>${MELDPUNT[m.soort] ? `<div><a class="btn small" href="${MELDPUNT[m.soort][0]}" target="_blank" rel="noopener">${MELDPUNT[m.soort][1]} ${icoon("extern", "klein")}</a></div>` : ""}
        ${["enisa", "aanvulling", "eindverslag"].includes(m.soort) ? `<details><summary>Wat ze willen weten</summary><textarea id="klaar" readonly rows="8" aria-label="Wat ze willen weten">${esc(klaartekst(i, m.soort))}</textarea><div class="row"><button type="button" class="btn small" id="kopieer">Kopiëren</button></div></details>` : ""}
        ${["herstel", "aanvulling"].includes(m.soort) ? `<label>Wanneer?<input type="datetime-local" name="op" value="${dateInput(Date.now())}" required></label>` : ""}
        <label>${NOOT[m.soort] ?? "Wanneer en hoe gemeld, of waarom het niet nodig is"}<textarea name="note" required minlength="10" maxlength="5000"></textarea></label>
        <div class="row"><button class="btn primary" value="ja">${m.soort === "klanten" ? "Bericht versturen" : m.soort === "herstel" ? "Is uit" : "Is gemeld"}</button><button class="btn" value="nee">Niet nodig</button></div></form>`
      : `<form class="panel fields" id="ef"><label>Wat heb je gedaan om het op te lossen?<textarea name="maatregelen" required minlength="10" maxlength="5000"></textarea></label><div class="row"><button class="btn primary">Afronden</button></div></form>`}`;
  const mf = $("#mf"), ef = $("#ef");
  if ($("#kopieer")) $("#kopieer").onclick = async () => { try { await navigator.clipboard.writeText($("#klaar").value); toast("Gekopieerd"); } catch { $("#klaar").select(); } };
  if (mf) mf.onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter, nodig = btn?.value !== "nee", { note, op } = formObj(mf);
    if (m.soort === "klanten" && nodig && !i.oefening && !(await confirmDlg("Bericht versturen?", i.orderIds ? "Het bericht gaat nu naar de klanten die je hebt gekozen." : "Het bericht gaat nu naar al je klanten.", "Versturen"))) return;
    busy(btn, async () => { await api(`/v1/admin/incidenten/${i.id}/melding`, { body: { soort: m.soort, nodig, note, ...(op && nodig ? { op: Math.max(new Date(op).getTime(), i.ontdektAt) } : {}) } }); toast("Vastgelegd"); rerender(); });
  };
  if (ef) ef.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api(`/v1/admin/incidenten/${i.id}/afronden`, { body: { maatregelen: formObj(ef).maatregelen } }); toast("Afgerond"); rerender(); }); };
}
