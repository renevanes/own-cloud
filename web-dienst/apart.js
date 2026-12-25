// Alleen hulp verkopen aan wie zijn cloud zelf regelt (src/broker/apart). Staat onder Aanbod.
export async function hulpAanbod(g, box) {
  const { esc, api, busy, toast, formObj } = g, r = await api("/v1/admin/alleen-hulp");
  box.innerHTML = `<form class="panel fields"><p style="margin:0">Voor wie zijn servers, opslag en adres op eigen naam heeft en die zelf betaalt. Jij helpt en ziet of de techniek goed werkt. Je krijgt geen sleutel van de cloud.</p>
    <label class="check"><input type="checkbox" name="aan"${r.aan ? " checked" : ""}> <span>Klanten kunnen dit bestellen</span></label>
    <label>Prijs per maand, met btw<input name="prijs" inputmode="decimal" required value="${esc(r.prijs.replace(".", ","))}" style="max-width:160px"></label>
    ${r.klanten ? `<p class="hint">${r.klanten === 1 ? "1 klant heeft dit nu." : `${r.klanten} klanten hebben dit nu.`} Zij houden hun prijs.</p>` : ""}
    <div class="row"><button class="btn primary">Opslaan</button></div></form>`;
  const f = box.querySelector("form");
  f.onsubmit = (e) => { e.preventDefault(); const v = formObj(f); busy(e.submitter, async () => { await api("/v1/admin/alleen-hulp", { method: "PUT", body: { aan: v.aan === "on", prijs: v.prijs } }); toast("Opgeslagen"); }); };
}
