// Extra opslag verkopen, en één klant ruimte zonder kosten geven (src/broker/ruimte).
const komma = (v) => String(v ?? "").replace(".", ",");

/** Onder Aanbod. */
export async function opslagAanbod(g, box) {
  const { esc, api, busy, toast, euro, formObj } = g, r = await api("/v1/admin/extra-opslag");
  box.innerHTML = `<form class="panel fields"><label class="check"><input type="checkbox" name="aan"${r.aan ? " checked" : ""}> <span>Klanten kunnen opslag bijkopen</span></label>
    <label>Prijs per ${r.stapGb} GB per maand, met btw <small>(leeg: de geschatte kosten)</small><input name="prijs" inputmode="decimal" value="${esc(komma(r.prijs))}" style="max-width:160px"></label>
    <p class="hint">De geschatte kosten met btw: ${r.kostprijs.map((k) => `${esc(k.titel)} ${euro(k.prijs)}`).join(", ")}. Wie al opslag kocht, houdt zijn prijs.</p>
    <div class="row"><button class="btn primary">Opslaan</button></div></form>`;
  const f = box.querySelector("form");
  f.onsubmit = (e) => { e.preventDefault(); const v = formObj(f); busy(e.submitter, async () => { await api("/v1/admin/extra-opslag", { method: "PUT", body: { aan: v.aan === "on", prijs: v.prijs } }); toast("Opgeslagen"); }); };
}

/** Op de pagina van een klant. */
export async function ruimteKlant(g, o, box) {
  const { esc, api, can, busy, toast, bytes, formObj, rerender } = g, pad = `/v1/admin/orders/${encodeURIComponent(o.id)}/ruimte`, r = await api(pad), s = r.opslag;
  box.innerHTML = `${s ? `<p>${s.gebruikt === null ? `${s.gb} GB opslag.` : `${esc(bytes(s.gebruikt))} van ${s.gb} GB in gebruik.`}${s.extraGb ? ` Daarvan is ${s.extraGb} GB bijgekocht.` : ""}</p>` : ""}
    ${can("offering") ? `<form class="fields"><div class="row"><label>Extra opslag zonder kosten, in GB<input name="gb" type="number" min="0" max="10000" value="${r.gratisGb}"></label><label>Extra gebruikers zonder kosten<input name="mensen" type="number" min="0" max="100" value="${r.gratisGebruikers}"></label></div><div class="row"><button class="btn">Opslaan</button></div></form>` : ""}`;
  const f = box.querySelector("form");
  if (f) f.onsubmit = (e) => { e.preventDefault(); const v = formObj(f); busy(e.submitter, async () => { await api(pad, { method: "PUT", body: { gratisGb: Number(v.gb), gratisGebruikers: Number(v.mensen) } }); toast("Opgeslagen"); rerender(); }); };
}
