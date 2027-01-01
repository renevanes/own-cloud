// Een heel bedrijf overzetten van Microsoft 365, voor de clouds van klanten (src/broker/microsoft.ts). Staat onder Aanbod.
export async function microsoftAanbod(g, box) {
  const { esc, api, busy, toast, formObj } = g, r = await api("/v1/admin/microsoft"), keuze = (w, naam) => `<option value="${w}"${r.stand === w ? " selected" : ""}>${naam}</option>`;
  box.innerHTML = `<form class="panel fields"><p style="margin:0">De beheerder van een bedrijf logt één keer in bij Microsoft en geeft toestemming. De cloud van dat bedrijf haalt daarna mail, agenda's, contacten, taken en bestanden van iedereen op. Dat kan alleen lezen, en hier bewaren we niets van wat er langskomt.</p>
    <label>Wie kan dit gebruiken<select name="stand">${keuze("uit", "Niemand")}${keuze("proef", "Alleen één cloud, om te proberen")}${keuze("aan", "Alle klanten")}</select></label>
    <label data-proef>Domein van die cloud<input name="proef" maxlength="253" autocapitalize="off" spellcheck="false" placeholder="Bijvoorbeeld jouwnaam.nl" value="${esc(r.proef)}"></label>
    <p class="hint">${r.bezig ? `${r.bezig === 1 ? "Er wordt nu 1 bedrijf overgezet." : `Er worden nu ${r.bezig} bedrijven overgezet.`} Zet je dit uit, dan staat dat stil.` : "Er wordt nu geen bedrijf overgezet."}</p>
    <details${r.id ? "" : " open"}><summary><b>Je aanmelding bij Microsoft</b></summary><div class="fields" style="margin-top:12px">
      <p class="hint" style="margin:0">Maak in Microsoft Entra één app-registratie voor al je klanten: voor accounts in elke organisatie, met het platform Web. Geef daar dit adres op als omleidings-URI:</p>
      <label>Adres om op terug te komen<input readonly value="${esc(r.terug)}" data-terug></label>
      <label>Toepassings-ID (client)<input name="id" maxlength="80" autocomplete="off" spellcheck="false" autocapitalize="off" value="${esc(r.id)}"></label>
      <label>Waarde van het clientgeheim<input name="geheim" type="password" maxlength="200" autocomplete="off" placeholder="${r.heeftGeheim ? "Ongewijzigd" : ""}"></label>
      <p class="hint">Voeg bij API-machtigingen voor Microsoft Graph deze toepassingsmachtigingen toe: ${r.vraagt.map((x) => `<code>${esc(x)}</code>`).join(", ")}.</p>
      <p class="hint">Zet in het manifest <code>groupMembershipClaims</code> op <code>DirectoryRole</code>. Zo zien wij of iemand echt beheerder van Microsoft 365 is.</p>
      <p class="hint">Laat je bedrijf ook verifiëren als uitgever bij Microsoft. Zonder dat staat er bij de toestemming dat je niet geverifieerd bent.</p></div></details>
    ${r.privacy ? "" : `<p class="hint">Publiceer eerst je privacyverklaring bij <a class="link" href="#/voorwaarden">Voorwaarden en privacy</a>. Een bedrijf moet die kunnen lezen voordat het toestemming geeft.</p>`}
    <div class="row"><button class="btn primary">Opslaan</button></div></form>`;
  const f = box.querySelector("form"), proef = f.querySelector("[data-proef]"), terug = f.querySelector("[data-terug]"), zet = () => { proef.hidden = f.stand.value !== "proef"; };
  f.stand.onchange = zet; zet(); terug.onfocus = () => terug.select();
  f.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api("/v1/admin/microsoft", { method: "PUT", body: formObj(f) }); toast("Opgeslagen"); await microsoftAanbod(g, box); }); };
}
