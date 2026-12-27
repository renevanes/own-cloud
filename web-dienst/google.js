// De knop "Doorgaan met Google" voor de clouds van klanten (src/broker/google.ts). Staat onder Aanbod.
export async function googleAanbod(g, box) {
  const { esc, api, busy, toast, formObj } = g, r = await api("/v1/admin/google"), keuze = (w, naam) => `<option value="${w}"${r.stand === w ? " selected" : ""}>${naam}</option>`;
  box.innerHTML = `<form class="panel fields"><p style="margin:0">Klanten houden dan hun agenda's, contacten en taken van Google bij door alleen in te loggen. Wij lezen alleen, en bewaren hier niets van wat er langskomt.</p>
    <label>Wie ziet de knop<select name="stand">${keuze("uit", "Niemand")}${keuze("proef", "Alleen één cloud, om te proberen")}${keuze("aan", "Alle klanten")}</select></label>
    <label data-proef>Domein van die cloud<input name="proef" maxlength="253" autocapitalize="off" spellcheck="false" placeholder="Bijvoorbeeld jouwnaam.nl" value="${esc(r.proef)}"></label>
    <p class="hint">Zet hem pas voor alle klanten aan als Google je aanmelding heeft goedgekeurd. Tot dan waarschuwt Google iedereen die inlogt. Zet je hem later uit, dan staat het bijwerken bij je klanten stil.</p>
    <details${r.id ? "" : " open"}><summary><b>Je aanmelding bij Google</b></summary><div class="fields" style="margin-top:12px">
      <p class="hint" style="margin:0">Maak bij Google Cloud één project voor al je klanten, met een client van het soort Webapplicatie. Geef daar dit adres op bij de toegestane omleidings-URI's:</p>
      <label>Adres om op terug te komen<input readonly value="${esc(r.terug)}" data-terug></label>
      <label>Client ID<input name="id" maxlength="200" autocomplete="off" spellcheck="false" value="${esc(r.id)}"></label>
      <label>Client secret<input name="geheim" type="password" maxlength="200" autocomplete="off" placeholder="${r.heeftGeheim ? "Ongewijzigd" : ""}"></label>
      <p class="hint">Dit vraagt de knop aan Google: ${r.vraagt.map((x) => `<code>${esc(x.split("/").pop())}</code>`).join(", ")}. Geef bij Google precies deze rechten op.</p></div></details>
    ${r.privacy ? "" : `<p class="hint">Publiceer eerst je privacyverklaring bij <a class="link" href="#/voorwaarden">Voorwaarden en privacy</a>. Google eist dat iemand die kan lezen voordat hij inlogt.</p>`}
    <div class="row"><button class="btn primary">Opslaan</button></div></form>`;
  const f = box.querySelector("form"), proef = f.querySelector("[data-proef]"), terug = f.querySelector("[data-terug]"), zet = () => { proef.hidden = f.stand.value !== "proef"; };
  f.stand.onchange = zet; zet(); terug.onfocus = () => terug.select();
  f.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api("/v1/admin/google", { method: "PUT", body: formObj(f) }); toast("Opgeslagen"); await googleAanbod(g, box); }); };
}
