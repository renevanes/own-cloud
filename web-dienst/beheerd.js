/** Clouds die jij voor klanten beheert: aan of uit bij Aanbod, wie er onderweg is, en per klant (src/broker/beheerd). */
import { day } from "./basis.js";

/** Onder Aanbod. */
export async function beheerAanbod(g, box) {
  const { api, busy, toast, formObj } = g, r = await api("/v1/admin/beheerd");
  box.innerHTML = `<form class="panel fields"><p style="margin:0">De klant zet zijn cloud op in de app. Daarna houd jij hem draaiende. Je krijgt geen herstelsleutel: die heeft de klant alleen.</p>
    <label class="check"><input type="checkbox" name="aan"${r.aan ? " checked" : ""}> <span>Klanten kunnen dit kiezen</span></label>
    <p class="hint">Het zit in de prijs van de bundel.${r.clouds ? ` ${r.clouds === 1 ? "Je beheert nu 1 cloud." : `Je beheert nu ${r.clouds} clouds.`} Zet je dit uit, dan blijft dat zo.` : ""}</p>
    <div class="row"><button class="btn primary">Opslaan</button></div></form>`;
  const f = box.querySelector("form");
  f.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api("/v1/admin/beheerd", { method: "PUT", body: { aan: formObj(f).aan === "on" } }); toast("Opgeslagen"); }); };
}

/** Bij Alle clouds: wie zijn cloud door jou laat beheren en nog niet draait, en waar het op wacht. */
export const onderwegLijst = (g, rijen) => (rijen.length ? `<h2>Onderweg (${rijen.length})</h2><p class="hint">Deze mensen laten hun cloud door jou beheren, maar hij draait nog niet. Help ze op weg als het lang duurt.</p>
  <ul class="list">${rijen.map((r) => `<li><a href="#/${r.soort === "klant" ? "klant" : "wachtlijst"}/${g.esc(r.id)}"><span class="title">${g.esc(r.naam)}</span><span class="sub">${g.esc(r.sub)}<br>${g.esc(r.uitleg)}</span><span class="end"><small class="muted">${day(r.sinds)}</small></span></a></li>`).join("")}</ul>` : "");

/** Op de pagina van een klant: wie beheert, en een knop om dat te wijzigen. */
export const beheerFeit = (g, o) => `<dt>Beheer</dt><dd>${o.beheerd ? "Wij beheren" : "Beheert zelf"}${g.can("customers.act") && o.bundle !== "alleen-hulp" && o.status !== "cancelled" ? ` · <a class="link" role="button" href="#/klant/${g.esc(o.id)}" id="beheerWissel">Wijzigen</a>` : ""}</dd>`;
export function beheerWissel(g, o) {
  const { $, api, busy, toast, confirmDlg, rerender } = g, knop = $("#beheerWissel");
  if (!knop) return;
  knop.onclick = async (e) => {
    e.preventDefault();
    const [kop, uitleg, ja] = o.beheerd ? ["Beheer teruggeven aan de klant?", "De klant lost storingen dan zelf op en vraagt hulp als dat nodig is. Dat staat ook in de app van de klant.", "Teruggeven"]
      : ["Deze cloud beheren?", "Jij let dan op de techniek en lost storingen op. Dat staat ook in de app van de klant. De herstelsleutel krijg je niet.", "Beheren"];
    if (!(await confirmDlg(kop, uitleg, ja))) return;
    await busy(null, async () => { await api(`/v1/admin/orders/${encodeURIComponent(o.id)}/beheerd`, { method: "PUT", body: { beheerd: !o.beheerd } }); toast("Opgeslagen"); rerender(); });
  };
}

/** De knop bij een server die aan staat, in de lijst op de pagina van een klant. */
export const herstartKnop = (g, o, x) => (g.can("customers.act") && x.state === "running" && ["ready", "payment_problem"].includes(o.status) ? `<br><button class="btn small" data-herstart="${g.esc(x.id)}">Herstarten</button>` : "");
export function herstartKnoppen(g, o, box, aantal) {
  const { $$, api, busy, toast, confirmDlg } = g;
  $$("[data-herstart]", box).forEach((b) => {
    b.onclick = async () => {
      const uitleg = aantal > 1 ? "Er wordt niets gewist. De andere servers nemen het zolang over." : "Er wordt niets gewist. De cloud is een paar minuten niet te bereiken.";
      if (!(await confirmDlg("Server herstarten?", uitleg, "Herstarten"))) return;
      await busy(b, async () => { await api(`/v1/admin/orders/${encodeURIComponent(o.id)}/herstart`, { body: { server: b.dataset.herstart } }); toast("De server herstart"); });
    };
  });
}
