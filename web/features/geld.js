import { controleerGeld } from "/shared/geldcontrole.js";
import { createBoekhouden } from "./boekhouden.js";
import { createGeldJaar } from "./geldjaar.js";
import { icoon } from "/shared/iconen.js";
import { euro } from "/shared/werkgetallen.js";
import { dagTekst, dagVan } from "./taken.js";

const VAK = { "1a": "Omzet met 21% btw", "1b": "Omzet met 9% btw", "1e": "Omzet met 0% of verlegde btw", "3a": "Verkocht buiten de EU", "3b": "Verkocht binnen de EU", "4a": "Gekocht buiten de EU", "4b": "Gekocht binnen de EU", "5b": "Btw die je terugkrijgt" };
const vandaag = () => dagVan(new Date());
const heel = (n) => n.toLocaleString("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const munt = (c, m) => (m === "EUR" ? euro(c) : (c / 100).toLocaleString("nl-NL", { style: "currency", currency: m }));

/** Het deel Geld bij Facturen (src/geld): te ontvangen, te betalen, btw per kwartaal en een bankafschrift inlezen. */
export function createGeld({ api, esc, st, zeg, kiesBedrijf, leeg, rij, venster, dlg, ga, teken, perBlad, probeer, titel, delen }) {
  const $ = (s, el = document) => el.querySelector(s);
  const boek = createBoekhouden({ api, esc, zeg, rij, venster, dlg, ga, teken, probeer });
  const jaar = createGeldJaar({ api, esc, rij, venster, dlg, ga, teken, probeer, titel, vandaag });
  const mijn = { blad: 0, k: null, btw: null, betalen: [], bank: null, uit: new Set() };
  const pager = (totaal, n) => { const bladen = Math.max(1, Math.ceil(totaal / n)); mijn.blad = Math.min(mijn.blad, bladen - 1); return bladen > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-gblad="-1" ${mijn.blad ? "" : "disabled"}>Vorige</button><span class="muted">${mijn.blad + 1} van ${bladen}</span><button type="button" class="ghost" data-gblad="1" ${mijn.blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>` : ""; };
  const facturen = (n) => (n === 1 ? "Eén factuur" : `${n} facturen`);

  async function overzicht() {
    const [g, pakket] = await Promise.all([api(`/api/geld?vandaag=${vandaag()}`), st.bedrijven.length && !st.bedrijf ? "" : boek.regel()]), laat = (n) => (n === 1 ? "waarvan één te laat" : `waarvan ${n} te laat`), b = g.btw;
    return `<ul class="file-list" id="geldLijst">${rij('data-gdoe="ontvangen"', "Te ontvangen", g.ontvangen.aantal ? [facturen(g.ontvangen.aantal), g.ontvangen.laat ? laat(g.ontvangen.laat) : ""].filter(Boolean).join(", ") : "Alles is betaald", g.ontvangen.aantal ? euro(g.ontvangen.bedrag) : "", "ophalen")}
      ${rij('data-gdoe="betalen"', "Te betalen", g.betalen.aantal ? [facturen(g.betalen.aantal), g.betalen.laat ? laat(g.betalen.laat) : ""].filter(Boolean).join(", ") : "Niets te betalen", g.betalen.aantal ? euro(g.betalen.bedrag) : "", "betaal")}
      ${b ? eigen(g, b) : rij('data-gdoe="kies"', "Btw, bank en je jaar", "Dit gaat per bedrijf. Kies er eerst een.", "", "kosten")}${b ? rij('data-gdoe="controle"', "Kosten controleren", "Dubbele facturen, prijsstijgingen en bijbehorende papieren", "", "kosten") : ""}${pakket}</ul>`;
  }
  /** Wat altijd over één bedrijf gaat. */
  const eigen = (g, b) => `${b.kor ? "" : rij('data-gdoe="btw"', "Btw", `Kwartaal ${b.kwartaal}, ${b.gedaan ? "aangifte gedaan" : `uiterlijk ${dagTekst(b.voor)}`}`, heel(b.saldo), "kosten")}
      ${rij('data-gdoe="bank"', "Bankafschrift", g.bank.open ? (g.bank.open === 1 ? "Eén betaling om na te kijken" : `${g.bank.open} betalingen om na te kijken`) : g.bank.laatst ? `Ingelezen tot en met ${dagTekst(g.bank.laatst)}` : "Lees het in, dan vinken we je facturen af", "", "bedrijf")}
      ${rij('data-gdoe="aanleveren"', "Naar je boekhouder", "Alle facturen van een kwartaal bij elkaar", "", "map")}${rij('data-gdoe="jaar"', "Je jaar", "Omzet, kosten en wat elke klant opleverde", "", "agenda")}`;

  // ───────── Te betalen ─────────
  async function betalen() {
    titel.textContent = "Te betalen"; mijn.betalen = (await api("/api/geld/betalen")).items; const n = perBlad() + 1, p = pager(mijn.betalen.length, n), nu = vandaag();
    if (!mijn.betalen.length) return leeg("goed", "Niets te betalen. Facturen van leveranciers die je zelf overmaakt, komen hier te staan.");
    return `<ul class="file-list" id="betaalLijst">${mijn.betalen.slice(mijn.blad * n, (mijn.blad + 1) * n).map((r) => rij(`data-betaal="${r.id}"`, esc(r.leverancier), [r.vervalt ? (r.vervalt < nu ? `Te laat, moest ${dagTekst(r.vervalt)} betaald zijn` : `Uiterlijk ${dagTekst(r.vervalt)}`) : "Zonder uiterste dag", esc(r.nummer)].filter(Boolean).join(" · "), munt(r.incl, r.valuta), r.anderIban ? "let-op" : "")).join("")}</ul>${p}`;
  }
  /** Betalen doe je in je bankapp: scan de code vanaf een ander scherm, of neem de gegevens over. */
  function betaalVenster(id) {
    const r = mijn.betalen.find((x) => x.id === id), over = (l, w, kopie = w) => (w ? `<li class="werk-veld geld-over"><small>${l}</small><span>${esc(w)}</span><button type="button" class="ghost icoonknop" data-over="${esc(kopie)}" aria-label="${l} kopiëren">${icoon("kopieer")}</button></li>` : "");
    venster(`<h3>${esc(r.leverancier)}</h3>${r.anderIban ? `<p class="inkoop-let erg">${icoon("let-op")}<span>Dit rekeningnummer was nieuw voor deze leverancier. Bel ze op een nummer dat je al kende voordat je betaalt.</span></p>` : ""}
      <div class="geld-betaal">${r.qr ? `<figure><img src="/api/geld/betalen/${r.id}/qr.svg" alt="QR-code om te betalen" width="150" height="150"><figcaption>Scan met je bankapp</figcaption></figure>` : ""}<ul class="werk-velden">${over("Bedrag", munt(r.incl, r.valuta), (r.incl / 100).toFixed(2).replace(".", ","))}${over("IBAN", r.iban.replace(/(.{4})(?=.)/g, "$1 "), r.iban)}${over("Kenmerk", r.nummer)}</ul></div>
      <label>Betaald op<input type="date" name="dag" required value="${vandaag()}"></label><p class="muted">Eigen Cloud betaalt nooit zelf.</p><div class="row-actions"><button type="button" class="ghost" data-naar>Naar de factuur</button><button type="button" class="ghost" data-vanzelf>Gaat vanzelf</button></div>`, {
      knop: "Betaald", bewaar: async (f) => { await api(`/api/inkoop/${r.id}`, { method: "PATCH", body: { betaald: f.dag.value } }); return () => zeg("Genoteerd als betaald.", () => api(`/api/inkoop/${r.id}`, { method: "PATCH", body: { betaald: null } })); },
    });
    for (const b of dlg.querySelectorAll("[data-over]")) b.onclick = () => navigator.clipboard.writeText(b.dataset.over).then(() => { b.innerHTML = icoon("vink"); }, () => {});
    $("[data-naar]", dlg).onclick = () => { dlg.close(); ga(`inkoop/${r.id}`); };
    $("[data-vanzelf]", dlg).onclick = () => { dlg.close(); probeer(async () => { await api(`/api/inkoop/${r.id}`, { method: "PATCH", body: { betalen: "vanzelf" } }); zeg("Deze hoef je niet over te maken.", () => api(`/api/inkoop/${r.id}`, { method: "PATCH", body: { betalen: "zelf" } })); await teken(); }); };
  }

  // ───────── Btw ─────────
  async function btw() {
    titel.textContent = "Btw"; const b = (mijn.btw = await api(`/api/geld/btw?vandaag=${vandaag()}${mijn.k ? `&jaar=${mijn.k.jaar}&kwartaal=${mijn.k.kwartaal}` : ""}`)); mijn.k = { jaar: b.jaar, kwartaal: b.kwartaal };
    const l = b.let, open = b.tot >= vandaag(), let_ = [
      l.nakijken ? rij('data-gdoe="nakijken"', l.nakijken === 1 ? "Eén factuur nog nakijken" : `${l.nakijken} facturen nog nakijken`, "Die tellen nog niet mee", "", "let-op") : "", l.concepten ? rij('data-gdoe="concepten"', l.concepten === 1 ? "Eén factuur is nog niet definitief" : `${l.concepten} facturen zijn nog niet definitief`, "Die tellen nog niet mee", "", "let-op") : ""].join("");
    const uitleg = [l.verlegd ? "Van een leverancier in het buitenland zonder btw op de factuur geef je zelf 21% btw aan. Je trekt die meteen weer af." : "", l.eten ? `De btw op eten en drinken (${euro(l.eten)}) telt niet mee, want die krijg je in de horeca niet terug.` : "", l.export ? "Werk voor klanten buiten de EU hoort meestal niet in de aangifte, spullen die je opstuurt wel." : "", l.vreemd ? "Facturen in een andere munt tellen niet mee." : "", l.zonderBtw ? "Facturen van leveranciers zonder btw tellen niet mee." : "", "Privégebruik, zoals van een auto, zit er niet in."].filter(Boolean);
    const na = b.gedaan && b.gedaan.saldo !== b.saldo;
    return `<div class="werk-week"><button type="button" class="ghost icoonknop" data-gkw="-1" aria-label="Vorig kwartaal">${icoon("links")}</button><span class="grow"><b>Kwartaal ${b.kwartaal} van ${b.jaar}</b><small>${b.gedaan ? `Aangifte gedaan op ${dagTekst(b.gedaan.dag)}` : open ? "Loopt nog" : `Aangifte uiterlijk ${dagTekst(b.voor)}`}</small></span><button type="button" class="ghost icoonknop" data-gkw="1" aria-label="Volgend kwartaal">${icoon("rechts")}</button></div>
      ${b.kor ? '<p class="note">Je facturen vallen onder de kleineondernemersregeling. Dan doe je meestal geen btw-aangifte.</p>' : ""}${na ? `<p class="note">${icoon("let-op")} Na je aangifte is het bedrag veranderd van ${heel(b.gedaan.saldo)} naar ${heel(b.saldo)}. Geef het verschil nog door.</p>` : ""}
      <p class="factuur-stand"><b>${heel(Math.abs(b.saldo))}</b><span>${b.saldo < 0 ? "Krijg je terug" : "Te betalen"}</span></p>${let_ ? `<ul class="file-list">${let_}</ul>` : ""}
      ${b.vakken.length ? `<table class="geld-btw"><thead><tr><th>Vak</th><th></th><th>Omzet</th><th>Btw</th></tr></thead><tbody>${b.vakken.map((v) => `<tr><th>${v.vak}</th><td>${VAK[v.vak]}</td><td>${v.vak === "5b" ? "" : heel(v.omzet)}</td><td>${["1e", "3a", "3b"].includes(v.vak) ? "" : heel(v.btw)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nog geen facturen in dit kwartaal.</p>`}
      <details class="geld-uitleg"><summary>Wat telt mee?</summary>${uitleg.map((t) => `<p>${t}</p>`).join("")}</details>
      <div class="row-actions">${b.vakken.length && !open ? `<a class="btn ghost" href="https://mijnzakelijk.belastingdienst.nl/" target="_blank" rel="noopener noreferrer">Naar de Belastingdienst</a>` : ""}${b.gedaan ? '<button type="button" class="ghost" data-gdoe="nietgedaan">Toch niet gedaan</button>' : open || !b.vakken.length ? "" : `<button type="button" class="primary" data-gdoe="gedaan">${icoon("vink")}Aangifte gedaan</button>`}</div>`;
  }
  const zetGedaan = (gedaan) => api("/api/geld/btw", { method: "PUT", body: { ...mijn.k, gedaan, vandaag: vandaag() } });

  // ───────── Bank ─────────
  const inlezen = '<button type="button" class="primary" data-gdoe="lees">Afschrift kiezen</button><button type="button" class="ghost" data-gdoe="hoe">Hoe kom ik eraan?</button>';
  async function bank() {
    titel.textContent = "Bankafschrift"; const b = (mijn.bank = await api("/api/bank")), met = b.items.filter((r) => r.voorstel), zonder = b.items.filter((r) => !r.voorstel), n = Math.max(3, perBlad() - 1);
    const file = '<input type="file" id="bankBestand" hidden accept=".xml,.940,.sta,.txt,.mt940,.swi,text/xml">';
    if (!b.items.length) return `${leeg("bedrijf", b.laatst ? `Alles is verwerkt tot en met ${dagTekst(b.laatst)}.` : "Lees een afschrift van je bank in. We zoeken bij elke betaling de factuur die erbij hoort.", inlezen)}${file}`;
    const alle = [...met, ...zonder], p = pager(alle.length, n), deze = alle.slice(mijn.blad * n, (mijn.blad + 1) * n), wie = (r) => esc(r.naam || r.tekst) || "Onbekend";
    const regel = (r) => { const v = r.voorstel; return v ? `<li class="geld-voorstel"><label class="check" title="Deze meenemen"><input type="checkbox" data-gkies="${r.id}" aria-label="${wie(r)}" ${mijn.uit.has(r.id) === v.zeker ? "" : "checked"}></label><button type="button" class="file-row" data-bank="${r.id}"><span class="grow"><b>${wie(r)}</b><small>${v.deel ? "Deel van " : "Hoort bij "}${esc(v.doelen.map((d) => d.sub || d.titel).join(", "))}</small></span><span class="werk-getal">${euro(r.bedrag)}</span></button></li>` : rij(`data-bank="${r.id}"`, wie(r), [dagTekst(r.dag), "Geen factuur gevonden"].join(" · "), euro(r.bedrag)); };
    const gekozen = met.filter((r) => mijn.uit.has(r.id) !== r.voorstel.zeker).length;
    return `<p class="muted werk-kort">${met.length ? "Klopt het? Dan staan deze facturen op betaald." : "Bij deze betalingen vonden we geen factuur. Mis je er een, voeg hem dan toe."}</p><ul class="file-list" id="bankLijst">${deze.map(regel).join("")}</ul>${p}
      <div class="row-actions">${zonder.length && !met.length ? '<button type="button" class="ghost" data-gdoe="allesover">Alles overslaan</button>' : ""}<button type="button" class="ghost" data-gdoe="lees">Nog een afschrift</button>${met.length ? `<button type="button" class="primary" data-gdoe="goed" ${gekozen ? "" : "disabled"}>${icoon("vink")}${gekozen === 1 ? "Eén betaling klopt" : `${gekozen} betalingen kloppen`}</button>` : ""}</div>${file}`;
  }
  const keuze = (r) => mijn.uit.has(r.id) !== r.voorstel.zeker;
  const sla = async (ids, tekst) => { await api("/api/bank/over", { method: "POST", body: { ids } }); zeg(tekst, () => api("/api/bank/terug", { method: "POST", body: { ids } })); await teken(); };
  async function bankVenster(id) {
    const r = mijn.bank.items.find((x) => x.id === id), k = (await api(`/api/bank/${id}/keuzes`)).items.slice(0, 5);
    venster(`<h3>${esc(r.naam) || "Betaling"}</h3><p class="factuur-stand"><b>${euro(r.bedrag)}</b><span>${dagTekst(r.dag)}</span></p>${r.tekst ? `<p class="werk-tekst">${esc(r.tekst)}</p>` : ""}${k.length ? `<p class="muted">Bij welke factuur hoort hij?</p><ul class="file-list">${k.map((x, i) => rij(`data-kies="${i}"`, esc(x.titel), esc(x.sub), euro(Math.abs(x.bedrag)))).join("")}</ul>` : '<p class="muted">Er staan geen facturen open waar hij bij kan horen.</p>'}<div class="row-actions"><button type="button" class="ghost" data-geen>Hoort niet bij een factuur</button></div>`);
    for (const b of dlg.querySelectorAll("[data-kies]")) b.onclick = () => { dlg.close(); probeer(async () => { const x = k[b.dataset.kies]; await api(`/api/bank/${id}/bij`, { method: "POST", body: { wat: x.wat, id: x.id } }); zeg("Genoteerd als betaald.", () => api("/api/bank/terug", { method: "POST", body: { ids: [id] } })); await teken(); }); };
    $("[data-geen]", dlg).onclick = () => { dlg.close(); probeer(() => sla([id], "Overgeslagen.")); };
  }
  async function lees(f) {
    const r = await fetch("/api/bank", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: f }), u = await r.json().catch(() => ({})); if (!r.ok) throw new Error(u.error ?? "Inlezen lukte niet");
    mijn.blad = 0; mijn.uit.clear(); zeg(!u.nieuw ? "Alles uit dit afschrift stond er al." : u.nieuw === 1 ? "Eén betaling ingelezen." : `${u.nieuw} betalingen ingelezen.`); await teken();
  }

  // ───────── Aanleveren ─────────
  /** Kort na een kwartaal gaat het vast over het vorige. */
  async function aanleveren(k) {
    if (!k) { const [j, m, d] = vandaag().split("-").map(Number), q = Math.ceil(m / 3); k = m % 3 === 1 || (m % 3 === 2 && d <= 15) ? (q === 1 ? { jaar: j - 1, kwartaal: 4 } : { jaar: j, kwartaal: q - 1 }) : { jaar: j, kwartaal: q }; }
    const a = await api(`/api/aanleveren?jaar=${k.jaar}&kwartaal=${k.kwartaal}`), totaal = a.inkoop + a.verkoop, let_ = [a.nakijken ? (a.nakijken === 1 ? "Eén factuur moet je nog nakijken." : `${a.nakijken} facturen moet je nog nakijken.`) : "", a.concepten ? (a.concepten === 1 ? "Eén factuur aan een klant is nog niet definitief." : `${a.concepten} facturen aan klanten zijn nog niet definitief.`) : ""].filter(Boolean);
    venster(`<h3>Naar je boekhouder</h3><div class="werk-week"><button type="button" class="ghost icoonknop" data-k="-1" aria-label="Vorig kwartaal">${icoon("links")}</button><span class="grow"><b>Kwartaal ${k.kwartaal} van ${k.jaar}</b><small>${a.verkoop} aan klanten, ${a.inkoop} van leveranciers</small></span><button type="button" class="ghost icoonknop" data-k="1" aria-label="Volgend kwartaal">${icoon("rechts")}</button></div>
      ${let_.map((t) => `<p class="note">${t}</p>`).join("")}${totaal ? `<ul class="file-list">${rij('data-a="download"', "Downloaden", "Eén bestand met alle facturen en twee lijsten", "", "download")}${a.linksAan ? rij('data-a="link"', "Link voor je boekhouder", "Werkt 30 dagen, alleen om te bekijken en te downloaden", "", "link") : ""}${rij('data-a="map"', "Map openen", "In Bestanden, bij Administratie", "", "map")}${rij('data-a="mail"', "Mail maken", a.mail ? `Aan ${esc(a.mail)}` : "Je leest hem na en verstuurt hem zelf", "", "mail")}</ul>` : `<p class="muted">In dit kwartaal staan geen facturen.</p>`}<button type="button" class="ghost" data-vanzelf>${icoon("klok")}${{ kwartaal: "Staat elk kwartaal vanzelf klaar", maand: "Staat elke maand vanzelf klaar", nooit: "Vanzelf klaarzetten" }[a.per]}</button>`);
    $("[data-vanzelf]", dlg).onclick = () => vanzelf(a, k);
    for (const b of dlg.querySelectorAll("[data-k]")) b.onclick = () => { const n = k.jaar * 4 + k.kwartaal - 1 + Number(b.dataset.k); probeer(() => aanleveren({ jaar: Math.floor(n / 4), kwartaal: (n % 4) + 1 })); };
    const lijst = $("ul", dlg); if (lijst) lijst.onclick = (e) => {
      const b = e.target.closest("[data-a]"), d = b?.dataset.a; if (!d) return; b.disabled = true;
      probeer(async () => {
        const { map } = await api("/api/aanleveren", { method: "POST", body: k });
        if (d === "map") { dlg.close(); location.hash = `bestanden/${map}`; return; }
        if (d === "download") { dlg.close(); const l = document.createElement("a"); l.href = `/api/bestanden/${map}/zip`; l.download = ""; l.click(); return; }
        const link = async () => (await api(`/api/bestanden/${map}/links`, { method: "POST", body: { dagen: 30 } })).url;
        if (d === "mail") return mail(a, k, map, link);
        const url = await link();
        venster(`<h3>Link voor je boekhouder</h3><p>Kwartaal ${k.kwartaal} van ${k.jaar}. Wie deze link heeft, kan je facturen zien. Geef hem alleen aan je boekhouder.</p><p class="werk-tekst">${esc(url)}</p><div class="row-actions"><button type="button" class="ghost" data-kopie>Kopiëren</button></div>`);
        $("[data-kopie]", dlg).onclick = async () => { await navigator.clipboard.writeText(url); zeg("De link is gekopieerd."); };
      }).finally(() => { b.disabled = false; });
    };
  }

  /** Zonder links gaan de facturen als bijlage mee, tot wat een gewone mailbox nog aanneemt. */
  async function mail(a, k, map, link) {
    const over = `kwartaal ${k.kwartaal} van ${k.jaar}`, open = (text, attachments) => { dlg.close(); return delen.mail.open({ to: a.mail, subject: `Facturen van ${over}`, text, ...(attachments ? { attachments } : {}) }); };
    if (a.linksAan) return open(`Hoi,\n\nMijn facturen van ${over} staan klaar. Je kunt ze 30 dagen bekijken en downloaden:\n${await link()}\n\nMist er iets, laat het me weten.`);
    const r = await fetch(`/api/bestanden/${map}/zip`), blob = r.ok ? await r.blob() : null;
    if (!blob) throw new Error("De facturen konden niet worden opgehaald."); if (blob.size > 15e6) throw new Error("Samen zijn de facturen te groot voor een mail. Download ze en geef ze op een andere manier door.");
    const base64 = await new Promise((goed, mis) => { const l = new FileReader(); l.onload = () => goed(l.result.split(",")[1]); l.onerror = mis; l.readAsDataURL(blob); });
    return open(`Hoi,\n\nIn de bijlage staan mijn facturen van ${over}.\n\nMist er iets, laat het me weten.`, [{ filename: `facturen-${k.jaar}-${k.kwartaal}.zip`, contentType: "application/zip", base64 }]);
  }
  function vanzelf(a, k) {
    venster(`<h3>Vanzelf klaarzetten</h3><label>Hoe vaak<select name="per">${Object.entries({ kwartaal: "Elk kwartaal", maand: "Elke maand", nooit: "Niet vanzelf" }).map(([id, l]) => `<option value="${id}" ${id === a.per ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Mailadres van je boekhouder<input type="email" name="mail" maxlength="200" value="${esc(a.mail)}" autocomplete="off"></label><p class="muted">Vanaf de tiende staat alles bij elkaar en krijg je een melding. De mail verstuur je zelf.</p>`, { bewaar: async (f) => { await api("/api/aanleveren/keuze", { method: "PUT", body: { per: f.per.value, mail: f.mail.value } }); return () => probeer(() => aanleveren(k)); } });
  }

  async function controle() {
    const dag = vandaag(), [a, r, p] = await Promise.all([api(`/api/abonnementen?vandaag=${dag}`), api("/api/inkoop?wat=goed&aantal=200"), api("/api/papieren?sorteer=eind&aantal=200").catch(() => null)]);
    const { dubbel, laat, kosten } = controleerGeld(r.items, a.items, p?.items ?? [], dag);
    const factuur = (i) => rij(`data-rekening="${i.id}"`, esc(i.leverancier), esc([i.nummer, i.datum].filter(Boolean).join(" · ")), munt(i.incl, i.valuta));
    const form = venster(`<h3 data-teken="kosten">Kosten controleren</h3>
      <p class="note">De controle gebruikt maximaal 200 goedgekeurde facturen en 200 papieren. Controleer zelf of de voorgestelde papieren erbij horen.</p>
      ${p ? "" : '<p class="note">Papieren zijn nu niet beschikbaar.</p>'}
      <h4 data-teken="let-op">Mogelijk dubbel · ${dubbel.length}</h4>${dubbel.map((groep) => `<ul class="file-list">${groep.map(factuur).join("")}</ul>`).join("")}
      <h4 data-teken="klok">Na de vervaldatum · ${laat.length}</h4><ul class="file-list">${laat.map(factuur).join("")}</ul>
      <h4 data-teken="kosten">Vaste kosten · ${kosten.length}</h4><p>${euro(a.perJaar)} per jaar voor rekeningen in euro’s.</p>
      <ul class="file-list">${kosten.map((i) => {
        const tekst = [i.duurder && `Duurder, voorheen ${munt(i.vorige, i.valuta)}`, i.mist ? "Verwachte factuur ontbreekt" : `Volgende rond ${dagTekst(i.volgende)}`].filter(Boolean).join(" · ");
        const links = i.documenten.map((d) => `<li><a class="file-row" href="#deel/papieren/${d.id}"><span class="grow">${esc(d.titel || d.naam)}${d.eind ? `<small>${dagTekst(d.eind)}</small>` : ""}</span></a></li>`);
        return rij(`data-rekening="${i.factuur}"`, esc(i.naam), tekst, munt(i.bedrag, i.valuta)) + links.join("");
      }).join("")}</ul>`);
    form.onclick = (e) => {
      const knop = e.target.closest("[data-rekening]");
      if (knop) { dlg.close(); ga(`inkoop/${knop.dataset.rekening}`); }
      if (e.target.closest("a")) dlg.close();
    };
  }
  const DOE = {
    controle,
    kies: () => kiesBedrijf(teken), boekhouden: () => boek.open(), aanleveren: () => aanleveren(), ontvangen: () => ga("facturen/open"), betalen: () => ga("betalen"), btw: () => ga("btw"), jaar: () => ga("jaar"), bank: () => ga("bank"), nakijken: () => ga("inkoop"), concepten: () => ga("facturen/concept"),
    gedaan: async () => { await zetGedaan(true); zeg("Genoteerd.", () => zetGedaan(false)); await teken(); }, nietgedaan: async () => { await zetGedaan(false); await teken(); },
    lees: () => { const i = $("#bankBestand"); i.onchange = () => { const f = i.files[0]; if (f) probeer(() => lees(f)); }; i.click(); },
    hoe: () => venster(`<h3>Een afschrift van je bank</h3><p>Log op een computer in bij je bank en zoek naar downloaden of exporteren. Kies als soort bestand CAMT.053 (xml) of MT940. Kies een periode, bijvoorbeeld de vorige maand.</p><p class="muted">Lees gerust een periode in die je al had; niets komt dubbel. Je bank krijgt geen toegang tot je cloud, en andersom ook niet.</p>`),
    goed: async () => { const ids = mijn.bank.items.filter((r) => r.voorstel && keuze(r)).map((r) => r.id), u = await api("/api/bank/goed", { method: "POST", body: { ids } }); mijn.uit.clear(); mijn.blad = 0; zeg(u.gezet === 1 ? "Eén betaling afgevinkt." : `${u.gezet} betalingen afgevinkt.`, () => api("/api/bank/terug", { method: "POST", body: { ids } })); await teken(); },
    allesover: () => { const ids = mijn.bank.items.map((r) => r.id); return sla(ids, ids.length === 1 ? "Eén betaling overgeslagen." : `${ids.length} betalingen overgeslagen.`); },
  };
  return {
    /** Vanuit de melding: "2025-4". */
    aanleveren: (wat) => { const [jaar, kwartaal] = (wat ?? "").split("-").map(Number); return aanleveren(jaar && kwartaal ? { jaar, kwartaal } : undefined); },
    overzicht, scherm: (welk) => ({ betalen, btw, bank, jaar: jaar.scherm })[welk](), begin: () => { mijn.blad = 0; mijn.k = null; jaar.begin(); },
    /** Een vinkje aan of uit; pas met de knop onderaan gebeurt er iets. */
    vinkje(el) { const id = el.dataset.gkies; if (!id) return false; if (mijn.uit.has(id)) mijn.uit.delete(id); else mijn.uit.add(id); teken(); return true; },
    tik(d) {
      if (jaar.tik(d)) return true;
      if (d.gdoe) probeer(() => DOE[d.gdoe]()); else if (d.betaal) betaalVenster(d.betaal); else if (d.bank) probeer(() => bankVenster(d.bank)); else if (d.gblad) { mijn.blad += Number(d.gblad); teken(); }
      else if (d.gkw) { const n = mijn.k.jaar * 4 + mijn.k.kwartaal - 1 + Number(d.gkw); mijn.k = { jaar: Math.floor(n / 4), kwartaal: (n % 4) + 1 }; teken(); } else return false;
      return true;
    },
  };
}
