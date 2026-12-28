import { icoon } from "/shared/iconen.js";
import { keus } from "/shared/deelscherm.js";
import { euro, leesEuro } from "/shared/werkgetallen.js";

/** Hoe Onkosten werkt, in een paar zinnen. */
export function hoeWerktHet({ ds, esc, st }) {
  const wie = st.stand?.beslissers ?? [];
  ds.venster(`<h3>Zo werkt Onkosten</h3><ol class="ok-hoe"><li>Je maakt een foto van de bon. Je eigen server leest het bedrag en de datum. Je kijkt het na en dient het in.</li>
    <li>${wie.length ? `${esc(wie.join(" of "))} kijkt ernaar. Dat is dezelfde persoon die over je verlof beslist.` : "Je beslist zelf over je eigen onkosten. Over die van een ander beslist wie de groep beheert, en anders de eigenaar van de cloud."}</li>
    <li>Is het goed, dan staat het bij wat je nog terugkrijgt. Wie het overmaakt, zet het daarna op betaald.</li><li>De bon komt in de administratie van de zaak en telt daar mee bij de kosten en de btw.</li></ol>
    <p class="muted">Alleen wie beslist ziet je bon, en pas nadat je hem indient. Je cloud maakt zelf geen geld over. Dit is geen salarisadministratie.</p>`);
}
/** Je rekening, een overzicht downloaden, en voor de eigenaar de regels. */
export async function instellen(ctx) {
  const { ds, zet, dlg, st, esc, teken } = ctx, s = await zet("", "GET"), r = s.regels, jaren = [...new Set([String(new Date().getFullYear()), ...s.jaren])]; st.stand = s;
  ds.venster(`<h3>Onkosten</h3><fieldset class="ok-keus"><legend>Waar je geld heen gaat</legend><label>IBAN<input name="iban" maxlength="42" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Bijvoorbeeld NL91 ABNA 0417 1643 00" value="${esc((s.rekening?.iban ?? "").replace(/(.{4})(?=.)/g, "$1 "))}"></label>
      <label>Op naam van<input name="naam" maxlength="70" autocomplete="off" placeholder="Bijvoorbeeld S. de Vries" value="${esc(s.rekening?.naam ?? "")}"></label></fieldset>
    ${s.eigenaar ? `<fieldset class="ok-keus"><legend>Regels voor iedereen</legend><div class="ok-twee"><label>Per kilometer<input name="km" inputmode="decimal" maxlength="8" required value="${euro(r.km, false)}"></label><label>Vanzelf goed tot en met<input name="vanzelf" inputmode="decimal" maxlength="10" placeholder="Bijv. 25" value="${r.vanzelf ? euro(r.vanzelf, false) : ""}"></label></div>
      <label>Bon verplicht vanaf<input name="bon" inputmode="decimal" maxlength="10" placeholder="Bijvoorbeeld 10" value="${r.bonVanaf === null ? "" : euro(r.bonVanaf, false)}"></label>
      ${s.zaken.length ? keus("zaak", "In de administratie van", s.zaken.map((z) => [z.id, esc(z.naam)]), r.zaak ?? s.zaken[0].id) : ""}
      <p class="muted">In 2026 en 2027 is 25 cent per kilometer onbelast. Laat een bedrag leeg als je die regel niet wilt. Wil je dat een ander het geld overmaakt, geef die dan bij <a href="#instellingen/gebruikers">Gebruikers</a> de rol Administratie.</p></fieldset>` : ""}
    <fieldset class="ok-keus"><legend>Overzicht voor een spreadsheet</legend><div class="ok-knoppen">${keus("jaar", "Jaar", jaren.map((j) => [j, j]), jaren[0])}<button type="button" class="ghost" data-csv="mij">${icoon("ophalen")}Van mij</button>${s.betaalt ? `<button type="button" class="ghost" data-csv="alle">${icoon("ophalen")}Van iedereen</button>` : ""}</div></fieldset>
    <p><button type="button" class="link" data-hoe>Hoe werkt dit?</button></p>`, async (f) => {
    if (f.iban.value.trim() !== (s.rekening?.iban ?? "") || f.naam.value !== (s.rekening?.naam ?? "")) await zet("/rekening", "PUT", { iban: f.iban.value, naam: f.naam.value });
    if (s.eigenaar) await zet("/regels", "PUT", { km: leesEuro(f.km.value), vanzelf: f.vanzelf.value.trim() ? leesEuro(f.vanzelf.value) : 0, bonVanaf: f.bon.value.trim() ? leesEuro(f.bon.value) : null, ...(f.zaak ? { zaak: Number(f.zaak.value) } : {}) });
  }, { daarna: teken });
  dlg.querySelector("[data-hoe]").onclick = () => hoeWerktHet(ctx);
  for (const b of dlg.querySelectorAll("[data-csv]")) b.onclick = () => { const a = document.createElement("a"); a.href = `/api/onkosten/export.csv?${new URLSearchParams({ jaar: dlg.querySelector("[name=jaar]").value, van: b.dataset.csv })}`; a.download = ""; a.click(); };
}
