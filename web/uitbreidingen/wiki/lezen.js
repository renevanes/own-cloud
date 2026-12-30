import { icoon } from "/shared/iconen.js";
import { CODE, CURSIEF, DOOR, isLijst, kopjes, leesRegel, leesStukjes, leesVakken, losDing, stukjesVan, VET } from "/shared/wikitekst.js";

/**
 * Een wikipagina als opmaak. `letters` maakt de tekst van één regel, voor lezen én schrijven (veld.js); `lees` maakt de hele pagina om te lezen, met echte
 * kopjes, lijsten en tabellen: dan kan een schermlezer er ook doorheen.
 */
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MERK = [[VET, "b"], [CURSIEF, "i"], [DOOR, "s"], [CODE, "code"]];
const inMerk = (t, m) => MERK.reduceRight((uit, [bit, el]) => (m & bit ? `<${el}>${uit}</${el}>` : uit), t);
const VAKNAAM = { info: "Uitleg", let: "Let op", goed: "Goed om te weten", citaat: "Citaat" }, VAKICOON = { info: "info", let: "let-op", goed: "goed" };
/** Waar een link heen gaat: iets in de app, een bijlage bij deze pagina of een website. */
export function linkDoel(adres) {
  const b = /^bijlage:(\d+)$/i.exec(adres); if (b) return { href: `/api/wiki/bijlage/${b[1]}/inhoud?download=1`, bijlage: Number(b[1]) };
  return adres[0] === "#" ? { href: adres } : { href: adres, buiten: /^https?:/i.test(adres) };
}

/** `ding(adres)` = hoe het nu heet en welk icoon, null als het weg is of je er niet bij mag, undefined als we het nog niet weten. */
export function letters(stukjes, { ding = () => undefined, schrijven = false } = {}) {
  let uit = "", i = 0;
  const stuk = (x) => {
    if (!x.b) return inMerk(esc(x.t), x.m);
    const { adres, naam } = losDing(x.b), d = ding(adres), binnen = `${icoon(d?.icoon ?? "link", "klein")}<span>${esc(d?.titel ?? naam)}</span>`;
    if (schrijven) return inMerk(`<span class="wiki-ding" contenteditable="false" data-b="${esc(x.b)}">${binnen}</span>`, x.m);
    return inMerk(d === null ? `<span class="wiki-ding weg" title="Dit is er niet meer, of je mag er niet bij">${binnen}</span>` : `<a class="wiki-ding" href="${esc(adres)}">${binnen}</a>`, x.m);
  };
  while (i < stukjes.length) {
    const l = stukjes[i].l; let t = ""; const van = i; do t += stuk(stukjes[i++]); while (i < stukjes.length && stukjes[i].l === l && l && !schrijven);
    if (!l) { uit += t; continue; } const d = linkDoel(l), kaal = stukjes.slice(van, i).map((x) => x.t).join("");
    uit += schrijven ? `<a href="${esc(l)}">${t}</a>` : `<a href="${esc(d.href)}"${d.buiten ? ' target="_blank" rel="noopener noreferrer"' : ""}${d.bijlage ? ` data-bijlage="${d.bijlage}" download="${esc(kaal)}"` : ""}>${d.bijlage ? icoon("bijlage", "klein") : ""}${t}</a>`;
  }
  return uit;
}

/**
 * De hele pagina. `bijlagen` = { nummer: { naam, kijk } }, `onder` = de pagina's hieronder, `vinken` = mag je hier iets afvinken.
 */
export function lees(tekst, { ding, bijlagen = {}, onder = [], vinken = false }) {
  const regels = tekst.split("\n"), in_ = (s, cel) => letters(leesStukjes(s, cel), { ding }), uit = [];
  let i = 0;
  const blok = (r) => leesRegel(regels[r]), tekstVan = (r, b) => letters(stukjesVan(regels[r], b), { ding });
  /** Een lijst met alles wat dieper zit erin. */
  function lijst(diep, vak) {
    const soort = blok(i).soort, el = soort === "nummer" ? "ol" : "ul"; let t = `<${el}${soort === "vink" ? ' class="wiki-vinken"' : ""}>`;
    while (i < regels.length) {
      const b = blok(i); if (!isLijst(b.soort) || b.vak !== vak || b.diep < diep || (b.diep === diep && b.soort !== soort)) break;
      if (b.diep > diep) { t += `<li class="los">${lijst(b.diep, vak)}</li>`; continue; }
      const r = i++, inhoud = tekstVan(r, b);
      t += soort === "vink" ? `<li class="${b.aan ? "aan" : ""}"><label class="wiki-vink"><input type="checkbox" data-vink="${r}" ${b.aan ? "checked" : ""} ${vinken ? "" : "disabled"}><span>${inhoud}</span></label>` : `<li>${inhoud}`;
      const v = i < regels.length ? blok(i) : null; if (v && isLijst(v.soort) && v.vak === vak && v.diep > diep) t += lijst(v.diep, vak);
      t += "</li>";
    }
    return `${t}</${el}>`;
  }
  function tabel() {
    const rijen = []; let breed = 0; while (i < regels.length && blok(i).soort === "rij") { const v = leesVakken(regels[i]).map((c) => in_(c.s, true)); breed = Math.max(breed, v.length); rijen.push({ kop: blok(i).kop, v }); i++; }
    const rij = ({ kop, v }) => `<tr>${Array.from({ length: breed }, (_, k) => (kop ? `<th scope="col">${v[k] ?? ""}</th>` : `<td>${v[k] ?? ""}</td>`)).join("")}</tr>`, kop = rijen[0].kop ? rijen.shift() : null;
    return `<div class="wiki-tabel" tabindex="0" role="group" aria-label="Tabel"><table>${kop ? `<thead>${rij(kop)}</thead>` : ""}<tbody>${rijen.map(rij).join("")}</tbody></table></div>`;
  }
  /** Eén ding: een lijst, een kop of een regel tekst. In een gekleurd vak kan dat ook. */
  function een(vak) {
    const b = blok(i); if (isLijst(b.soort)) return lijst(b.diep, vak);
    const r = i++, t = tekstVan(r, b), n = /^kop([123])$/.exec(b.soort); return n ? `<h${Number(n[1]) + 1} class="wiki-k${n[1]}" data-regel="${r}" tabindex="-1">${t}</h${Number(n[1]) + 1}>` : t ? `<p>${t}</p>` : '<p class="wit"></p>';
  }
  while (i < regels.length) {
    const b = blok(i);
    if (b.vak) { const { vak } = b; let t = ""; while (i < regels.length && blok(i).vak === vak) t += een(vak); uit.push(vak === "citaat" ? `<blockquote class="wiki-vak citaat">${t}</blockquote>` : `<div class="wiki-vak ${vak}" role="note" aria-label="${VAKNAAM[vak]}">${icoon(VAKICOON[vak])}<div>${t}</div></div>`); continue; }
    if (b.soort === "rij") { uit.push(tabel()); continue; }
    if (b.soort === "code") { const c = []; while (i < regels.length && blok(i).soort === "code") c.push(regels[i++].slice(1)); uit.push(`<pre class="wiki-code" tabindex="0"><code>${esc(c.join("\n"))}</code></pre>`); continue; }
    if (b.soort === "lijn") { i++; uit.push("<hr>"); continue; }
    if (b.soort === "beeld") { i++; uit.push(beeld(b, bijlagen)); continue; }
    if (b.soort === "inhoud") { i++; const k = kopjes(tekst), laagst = Math.min(...k.map((x) => x.diep)); if (k.length) uit.push(`<nav class="wiki-inhoud" aria-label="Inhoud van deze pagina"><b>Inhoud</b><ul>${k.map((x) => `<li data-diep="${x.diep - laagst}"><button type="button" class="link" data-naar="${x.regel}">${esc(x.tekst)}</button></li>`).join("")}</ul></nav>`); continue; }
    if (b.soort === "paginas") { i++; if (onder.length) uit.push(`<nav class="wiki-onder" aria-label="Pagina's hieronder"><ul>${onder.map((p) => `<li><a href="#deel/wiki/${p.id}">${icoon("tekst", "klein")}${esc(p.titel || "Zonder naam")}</a></li>`).join("")}</ul></nav>`); continue; }
    uit.push(een(""));
  }
  return uit.join("");
}
/** Een plaatje met zijn onderschrift. Is het bestand weg, dan zie je dat. */
export function beeld(b, bijlagen) {
  const f = bijlagen[b.bijlage], naam = f?.naam ?? "";
  if (!f) return `<figure class="wiki-beeld weg"><span>${icoon("foto")}Deze foto is er niet meer.</span></figure>`;
  if (f.kijk !== "beeld") return `<p><a href="/api/wiki/bijlage/${b.bijlage}/inhoud?download=1" data-bijlage="${b.bijlage}" download="${esc(naam)}">${icoon("bijlage", "klein")}${esc(b.onder || naam)}</a></p>`;
  return `<figure class="wiki-beeld ${b.maat}"><button type="button" class="wiki-kijk" data-kijk="${b.bijlage}" aria-label="${esc(b.onder || naam)}, groot bekijken"><img src="/api/wiki/bijlage/${b.bijlage}/${b.maat === "klein" ? "klein" : "beeld"}" alt="${esc(b.onder || naam)}" loading="lazy"></button>${b.onder ? `<figcaption>${esc(b.onder)}</figcaption>` : ""}</figure>`;
}
export { esc };
