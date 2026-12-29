// Opbouw van de prijs (wat klanten zien) en de jaarlijkse prijsherziening (src/broker/prijs).
import { prijskeuzes } from "./prijskeuzes.js";

const klanten = (n) => (n === 1 ? "1 klant" : `${n} klanten`);

export async function prijs(g) {
  const { $, $$, esc, root, api, busy, toast, confirmDlg, formDlg, euro, rerender } = g;
  const datum = (s) => new Date(`${s}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  const keuzes = prijskeuzes(g);
  const r = await api("/v1/admin/prijs");
  // Opnieuw tekenen via het menu: dan blijft op de telefoon elk kopje een uitklapblok.
  const doe = (b, pad, method, body, klaar) => busy(b, async () => { await api(pad, { method, body }); toast(klaar); await rerender(); });

  const DELEN = [["servers", "Servers"], ["opslag", "Opslag"], ["betaling", "Betaling en domein"], ["vergoeding", "Vergoeding"], ["btw", "Btw"], ["totaal", "Prijs"]];
  /** Een pakket per kolom, zodat het ook op een telefoon past. */
  function opbouw(bundels) {
    const met = bundels.filter((b) => b.verdeling), zonder = bundels.filter((b) => !b.verdeling);
    const geenDomein = met.length && met.every((b) => b.verdeling.zonderDomein);
    return `${met.length ? `<div class="table-wrap"><table class="data"><thead><tr><th><span class="sr">Per maand</span></th>${met.map((b) => `<th class="num">${esc(b.titel)}</th>`).join("")}</tr></thead><tbody>
        ${DELEN.map(([k, naam]) => `<tr><td>${k === "betaling" && geenDomein ? "Betaling" : naam}</td>${met.map((b) => `<td class="num">${euro(b.verdeling[k])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : ""}
      ${zonder.map((b) => `<p class="note warn">${esc(b.titel)}: ${b.onbekend.length ? `vul bij Kosten eerst de prijs in van ${b.onbekend.map(esc).join(", ")}.` : "de kosten zijn hoger dan de prijs. Klanten zien hier geen verdeling."}</p>`).join("")}`;
  }
  const stand = (h) => (h.ingetrokken ? "Ingetrokken" : [h.gepland ? `${klanten(h.gepland)} gepland` : "", h.klaar ? `${klanten(h.klaar)} ingesteld` : "", h.vervallen ? `${klanten(h.vervallen)} zelf gewijzigd` : ""].filter(Boolean).join(", "));

  function teken() {
    const v = r.voorstel, blok = r.voorwaarden === "mist";
    root.innerHTML = `<h1>Prijs en herziening</h1>
      <h2>Waar het geld heen gaat</h2>
      <label class="check"><input type="checkbox" id="tonen" ${r.tonen ? "checked" : ""}> Laat klanten deze verdeling zien</label>
      <p class="hint">Bij elk pakket, bij het abonnement en op nieuwe facturen. De kosten zijn schattingen; je past ze aan bij <a class="link" href="#/kosten">Kosten</a>.</p>
      ${opbouw(r.bundels)}
      ${keuzes.html(r)}
      <h2>Prijs herzien</h2>
      <p>Hooguit één keer per jaar mag het bedrag van je klanten mee met de kosten, omhoog en omlaag. Je vergoeding blijft gelijk. Klanten horen het 60 dagen vooraf. Er verandert niets zolang jij dat niet bevestigt.</p>
      ${v.regels.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Klant</th><th>Pakket</th><th class="num">Kosten toen</th><th class="num">Kosten nu</th><th class="num">Betaalt nu</th><th class="num">Wordt</th></tr></thead><tbody>
        ${v.regels.map((x) => `<tr><td><a class="link" href="#/klant/${esc(x.orderId)}">${esc(x.domein)}</a></td><td>${esc(x.bundel)}</td><td class="num">${euro(x.kostenOud)}</td><td class="num">${euro(x.kostenNieuw)}</td><td class="num">${euro(x.oud)}</td><td class="num"><b>${euro(x.nieuw)}</b></td></tr>`).join("")}</tbody></table></div>
        ${v.gelijk ? `<p class="hint">Voor ${klanten(v.gelijk)} blijft het bedrag gelijk.</p>` : ""}`
      : `<p class="note">De kosten zijn niet veranderd, dus er valt niets te herzien.</p>`}
      ${v.onbekend.length ? `<p class="note warn">Niet te berekenen voor ${v.onbekend.map(esc).join(", ")}. Kijk de prijzen bij Kosten na.</p>` : ""}
      ${blok ? `<p class="note warn">In je voorwaarden staat nog niet dat je de prijs één keer per jaar herziet. Publiceer eerst de nieuwe voorbeeldtekst bij <a class="link" href="#/voorwaarden">Voorwaarden en privacy</a>.</p>` : ""}
      <p class="note warn">Laat een jurist je voorwaarden en dit bericht nakijken voordat je dit gebruikt.${r.mail ? "" : " Je Dienst verstuurt nu geen mail. Klanten zien het dan alleen in de app, en dat is misschien niet genoeg."}</p>
      ${v.regels.length && !blok ? (r.eigenaar ? `<div class="row"><button class="btn primary" id="herzie">Herziening aankondigen</button></div>` : `<p class="hint">Alleen een eigenaar kan een herziening aankondigen.</p>`) : ""}
      ${r.herzieningen.length ? `<h2>Eerdere herzieningen</h2><ul class="list">${r.herzieningen.map((h) => `<li><div class="item"><span class="title">Gaat in op ${datum(h.ingang)}</span><span class="sub">${stand(h)}${h.ingetrokken ? "" : `<br>${h.gemaild} van ${h.klanten} ook per mail`}</span>
        <span class="end">${r.eigenaar && !h.ingetrokken && !h.klaar && h.gepland ? `<button class="btn small" data-terug="${esc(h.id)}">Intrekken</button>` : ""}</span></div></li>`).join("")}</ul>` : ""}`;
    keuzes.koppel(r, doe);
    $("#tonen").onchange = (e) => doe(null, "/v1/admin/prijs", "PUT", { tonen: e.target.checked }, "Opgeslagen");
    $$("[data-terug]").forEach((b) => b.onclick = async () => {
      if (await confirmDlg("Herziening intrekken?", "Je klanten krijgen bericht dat hun prijs gelijk blijft.", "Intrekken", true)) await doe(b, `/v1/admin/prijs/herziening/${encodeURIComponent(b.dataset.terug)}/intrekken`, "POST", {}, "Ingetrokken");
    });
    const h = $("#herzie");
    if (h) h.onclick = async () => {
      const w = await formDlg("Herziening aankondigen", v.regels.length === 1 ? "1 klant krijgt nu bericht met het nieuwe bedrag en de berekening." : `${v.regels.length} klanten krijgen nu bericht met het nieuwe bedrag en de berekening.`,
        `<label>Gaat in op<input type="date" name="ingang" required min="${esc(r.vroegste)}" value="${esc(r.vroegste)}"></label><label class="check"><input type="checkbox" name="akkoord" required> Mijn voorwaarden staan dit toe en een jurist heeft ze nagekeken</label>`, "Aankondigen");
      if (w) await doe(h, "/v1/admin/prijs/herziening", "POST", { ingang: w.ingang, akkoord: "akkoord" in w, kenmerk: v.kenmerk }, "Aangekondigd");
    };
  }
  teken();
}
