/** Voorwaarden, privacyverklaring en verwerkersovereenkomst. */
import { $, busy, confirmDlg, day, esc, root, setMsg, toast } from "./basis.js";
import { icoon } from "./iconen.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";

// De Dienst host ze zelf (/voorwaarden, /privacy, /verwerkersovereenkomst); zie src/broker/juridisch.ts.

const DOCS = [["voorwaarden", "Voorwaarden"], ["privacy", "Privacyverklaring"], ["verwerkersovereenkomst", "Verwerkersovereenkomst"]];
/** Tekst die nog niet is opgeslagen, per document (zolang deze pagina open is). */
const docDrafts = {};

export async function voorwaarden(tab) {
  const kind = DOCS.some(([k]) => k === tab) ? tab : "voorwaarden";
  const r = await api("/v1/admin/juridisch");
  const d = r.documents.find((x) => x.kind === kind);
  const own = kind === "voorwaarden" ? r.own.termsUrl : kind === "privacy" ? r.own.privacyUrl : false;
  const ownUrl = kind === "voorwaarden" ? r.termsUrl : r.privacyUrl;
  const path = new URL(d.url).pathname;
  const draft = docDrafts[kind] !== undefined && docDrafts[kind] !== d.body ? docDrafts[kind] : null;
  root.innerHTML = `<h1>Voorwaarden en privacy</h1>
    <p class="lead">Je algemene voorwaarden, privacyverklaring en verwerkersovereenkomst. Je Dienst zet ze op een eigen pagina; de app en het bestellen linken er vanzelf naartoe.</p>
    <div class="note warn"><b>Dit is een voorbeeld, geen juridisch advies. Laat het nakijken.</b><br class="alleen-pc"><small class="alleen-pc">Het voorbeeld komt uit de gegevens van je Dienst: je bedrijf, je bundels en prijzen, en de partijen waar alles echt staat. Lees het na en pas aan wat niet bij jou past.</small></div>
    <nav class="tabs" aria-label="Document">${DOCS.map(([k, l]) => `<a href="#/voorwaarden/${k}"${k === kind ? ' aria-current="page"' : ""}>${esc(l)}${r.documents.find((x) => x.kind === k)?.published ? "" : " · nog niet"}</a>`).join("")}</nav>
    <div class="fields"><div class="panel">
      <div>${d.published ? `<span class="chip ok">Gepubliceerd</span> Versie ${d.version}, laatst gewijzigd op ${day(d.updatedAt)}${d.updatedBy ? ` door ${esc(d.updatedBy)}` : ""}.` : `<span class="chip">Nog niet gepubliceerd</span> Maak een voorbeeld, lees het na en publiceer het.`}</div>
      <div class="hint">${kind === "verwerkersovereenkomst" ? "Je voorwaarden en je privacyverklaring verwijzen naar deze pagina. Hij geldt voor wat er in de clouds van je klanten staat."
        : own ? `In de app staat je eigen link uit <a href="#/huisstijl">Huisstijl</a>: ${esc(ownUrl)}. Die gaat voor; maak hem daar leeg om deze pagina te gebruiken.`
        : d.published ? "Deze pagina staat in de app en bij het bestellen." : "Zodra je publiceert, staat deze pagina in de app en bij het bestellen."}</div>
      ${d.published ? `<div><a class="btn small" href="${esc(path)}" target="_blank" rel="noopener">Bekijken ${icoon("extern", "klein")}</a></div>` : ""}
    </div>
    <form class="panel fields" id="jf">
      <div class="row"><button type="button" class="btn" id="gen">Maak een voorbeeld</button><button type="button" class="btn" id="prev">Bekijken zoals klanten het zien</button></div>
      <label>Tekst<textarea name="body" class="doc" spellcheck="true" placeholder="Kies Maak een voorbeeld, of plak je eigen tekst.">${esc(draft ?? d.body)}</textarea>
        <small>Opmaak: <code># Kop</code>, <code>## Tussenkop</code>, <code>- opsomming</code>, <code>**vet**</code> en <code>[tekst](https://…)</code>. Een lege regel begint een nieuwe alinea. Plekken met [vul in: …] vul je zelf aan.</small></label>
      ${d.published ? `<label class="check"><input type="checkbox" name="announce"> Klanten een bericht sturen dat dit is gewijzigd</label>
      <label id="sumWrap" hidden>Wat er verandert <small>(één zin; komt in het bericht in de app, 30 dagen zichtbaar)</small><input name="summary" maxlength="300"></label>` : ""}
      <div class="row"><button class="btn primary">${d.published ? "Opslaan en publiceren" : "Publiceren"}</button></div><p class="msg${draft ? " ok" : ""}" id="jm">${draft ? "Je tekst die nog niet is opgeslagen, staat er nog." : ""}</p>
    </form></div>
    ${d.history.length > 1 ? `<h2>Eerdere versies</h2><ul class="list">${d.history.slice(1).map((h) => `<li><a href="${esc(path)}?versie=${h.version}" target="_blank" rel="noopener"><span class="title">Versie ${h.version}</span><span class="sub">${day(h.at)}</span></a></li>`).join("")}</ul>` : ""}`;
  const f = $("#jf");
  const ta = f.elements.body;
  const ann = f.elements.announce;
  ta.oninput = () => { docDrafts[kind] = ta.value; };
  if (ann) ann.onchange = () => { $("#sumWrap").hidden = !ann.checked; };
  $("#gen").onclick = () => busy($("#gen"), async () => {
    const changed = ta.value.trim() && ta.value.trim() !== d.body.trim();
    if (changed && !(await confirmDlg("Tekst vervangen?", "De tekst in het veld wordt vervangen door een nieuw voorbeeld. Wat je nog niet hebt opgeslagen, gaat verloren.", "Vervangen"))) return;
    const x = await api(`/v1/admin/juridisch/${kind}/voorbeeld`);
    ta.value = x.body;
    docDrafts[kind] = x.body;
    setMsg($("#jm"), `Voorbeeld gemaakt uit de gegevens van je Dienst${d.published ? "; de gepubliceerde tekst blijft staan tot je opslaat" : ""}. Lees het na en vul aan wat ontbreekt.`, true);
  });
  $("#prev").onclick = () => busy($("#prev"), async () => {
    if (ta.value.trim().length < 20) throw new Error("Er is nog geen tekst om te bekijken");
    const res = await api(`/v1/admin/juridisch/${kind}/weergave`, { body: { body: ta.value }, raw: true });
    $("#viewerFrame").title = "Voorbeeld";
    $("#viewerFrame").srcdoc = await res.text();
    $("#viewer").showModal();
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (/\[vul in/i.test(ta.value) && !(await confirmDlg("Nog niet alles ingevuld", "Er staan nog plekken met [vul in: …] in de tekst. Toch publiceren?", "Toch publiceren"))) return;
    await busy(e.submitter, async () => {
      try {
        const x = await api(`/v1/admin/juridisch/${kind}`, { method: "PUT", body: { body: ta.value, announce: !!ann?.checked, summary: f.elements.summary?.value ?? "" } });
        delete docDrafts[kind];
        toast(!x.changed ? "Niets gewijzigd" : x.announcement ? `Gepubliceerd als versie ${x.document.version}; je klanten krijgen een bericht` : `Gepubliceerd als versie ${x.document.version}`);
        rerender();
      } catch (err) { setMsg($("#jm"), err.message); }
    });
  };
}
