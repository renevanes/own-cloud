// Je klant een factuur online laten betalen (src/geld/betaallink.ts). De betaaldienst stel je in bij Koppelingen.
import { euro } from "/shared/werkgetallen.js";

export function createBetaallink({ api, esc, zeg, venster, dlg, teken, probeer }) {
  const $ = (s) => dlg.querySelector(s), pad = (f) => `/api/facturen/${f.id}/betaallink`;
  const maak = (f) => api(pad(f), { method: "POST", body: {} });

  async function open(f) {
    const s = await api(pad(f));
    if (s.link) return toon(f, s);
    if (!s.kan) {
      venster(`<h3>Online laten betalen</h3><p>Koppel je betaaldienst, zoals Mollie. Je klant betaalt dan met een link, en het geld komt bij jouw eigen betaaldienst binnen.</p><div class="row-actions"><button type="button" class="ghost" data-koppel>Naar koppelingen</button></div>`);
      $("[data-koppel]").onclick = () => { dlg.close(); location.hash = "instellingen/koppelingen"; }; return;
    }
    venster(`<h3>Betaallink maken</h3><p>Je klant betaalt ${euro(f.open)} via ${esc(s.dienst)}. De link komt ook in de mail met je factuur te staan.</p>${s.fout ? `<p class="note">${esc(s.fout)}</p>` : ""}`, { knop: "Link maken", bewaar: async () => { const n = await maak(f); return () => (n.link ? toon(f, n) : zeg("Voor deze factuur hoeft niets meer betaald te worden.")); } });
  }
  function toon(f, s) {
    venster(`<h3>Betaallink</h3><label>Hier betaalt je klant ${euro(f.open)}<input name="adres" readonly value="${esc(s.link)}"></label><p class="muted">${s.volgt ? "Is er betaald, dan vinken wij de factuur vanzelf af. Dat kan een uur duren." : "Wij horen niet of er betaald is. Vink de factuur zelf af."}</p>
      <div class="row-actions"><button type="button" class="ghost danger" data-stop>Stoppen</button><button type="button" class="primary" data-deel>${navigator.share ? "Delen" : "Kopiëren"}</button></div>`);
    $("[data-deel]").onclick = async () => {
      if (navigator.share) { try { await navigator.share({ title: f.nummer, url: s.link }); } catch { /* bedacht zich */ } return; }
      $("[name=adres]").select(); try { await navigator.clipboard.writeText(s.link); $("[data-deel]").textContent = "Gekopieerd"; } catch { /* hij staat al geselecteerd */ }
    };
    $("[data-stop]").onclick = () => probeer(async () => { await api(pad(f), { method: "DELETE" }); dlg.close(); zeg(s.volgt ? "Met deze link kan niet meer betaald worden." : "De link staat niet meer in je mail."); await teken(); });
  }
  /** Is er al betaald? Zonder dat iemand daarop hoeft te wachten. */
  function kijk(f) { if (f.betaallink) api(`${pad(f)}/kijk`, { method: "POST", body: {} }).then((r) => { if (r.open !== f.open) teken(); }).catch(() => { /* de server vraagt het elk uur zelf */ }); }
  /** Heb je een betaaldienst, dan gaat er vanzelf een link mee met de mail. Lukt dat niet, dan gaat de mail gewoon zonder. */
  async function bijMail(f) {
    if (f.betaallink || !(f.open > 0)) return f;
    try { const s = await api(pad(f)); if (!s.kan || s.fout || s.zelfGestopt) return f; await maak(f); return await api(`/api/facturen/${f.id}`); }
    catch (err) { zeg(`Er staat geen betaallink in: ${err.message}`); return f; }
  }
  return { open, kijk, bijMail };
}
