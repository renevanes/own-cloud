/**
 * De pagina waarop iemand zonder account ondertekent (src/tekenen/pagina.ts): eerst lezen, dan tekenen. Zonder dit script werkt het ook: dan staat alles
 * onder elkaar, open je de pdf met de knop en is je getypte naam je handtekening.
 */
import { pdfBlad } from "/shared/pdfblad.js";
import { tekenvlak } from "/shared/tekenvlak.js";

const $ = (s) => document.querySelector(s), form = $("#teken"), maak = (soort, klas, tekst) => { const el = document.createElement(soort); el.className = klas; el.textContent = tekst; if (soort === "button") el.type = "button"; return el; };
for (const href of ["/shared/vergroten.css", "/shared/tekenen.css"]) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; document.head.append(l); }

if (form) {
  const lezen = $("#lezen"), zetten = $("#zetten"), vak = $("#bladen"), veld = vak.dataset.veld ? JSON.parse(vak.dataset.veld) : null, mis = $("#mis"), knop = form.querySelector("button:not([type])");
  // ───────── Lezen ─────────
  vak.hidden = false;
  const pdf = pdfBlad(vak, { url: vak.dataset.pdf, maten: JSON.parse(vak.dataset.maten), opBlad(n, laag) {
    if (veld?.blad !== n) return; const p = maak("div", "pd-plek", "Jij tekent hier"); Object.assign(p.style, { left: `${veld.x * 100}%`, top: `${veld.y * 100}%`, width: `${veld.b * 100}%`, height: `${veld.h * 100}%` });
    laag.append(p);
  } });
  const verder = maak("button", "knop", "Verder naar ondertekenen"); $("#lezen .knoppen").prepend(verder);
  if (veld?.blad) { const p = maak("p", "klein", `Jouw handtekening komt op bladzijde ${veld.blad + 1}.`), b = maak("button", "tekstknop", "Bekijk die plek"); b.onclick = () => pdf.naar(veld.blad); p.append(" ", b); lezen.append(p); }

  // ───────── Tekenen ─────────
  const vlak = $("#vlak"), getypt = $("#getypt"), wissel = maak("button", "tekstknop", "Liever je naam typen"); let typen = false; const hand = tekenvlak(vlak, { anders: () => { mis.hidden = true; } });
  const soort = () => { vlak.hidden = typen; getypt.hidden = !typen; wissel.textContent = typen ? "Liever tekenen" : "Liever je naam typen"; mis.hidden = true; }; soort();
  getypt.after(wissel); wissel.onclick = () => { typen = !typen; soort(); };
  const terug = maak("button", "tekstknop", "Terug naar het stuk"); zetten.prepend(terug);
  const stap = (n) => { lezen.hidden = n !== 1; zetten.hidden = n !== 2; scrollTo(0, 0); }; stap(1);
  // Met de knop Terug van je telefoon ga je van tekenen naar lezen, niet van de pagina af.
  verder.onclick = () => { history.pushState({ stap: 2 }, ""); stap(2); }; terug.onclick = () => history.back(); addEventListener("popstate", (e) => stap(e.state?.stap === 2 ? 2 : 1)); if (history.state?.stap === 2) stap(2);
  const zeg = (tekst) => { mis.textContent = tekst; mis.hidden = false; };
  form.onsubmit = async (e) => {
    e.preventDefault(); mis.hidden = true; if (!typen && hand.leeg()) return zeg("Zet eerst je handtekening, of kies ervoor om je naam te typen.");
    form.elements.lijnen.value = typen ? "" : JSON.stringify(hand.lijnen()); knop.disabled = true;
    try {
      const r = await fetch(form.action, { method: "POST", body: new URLSearchParams(new FormData(form)) }); if (r.ok) { history.replaceState(null, ""); return location.replace(r.url); }
      zeg(new DOMParser().parseFromString(await r.text(), "text/html").querySelector("main p:last-of-type")?.textContent || "Dat lukte niet. Probeer het zo opnieuw.");
    } catch { zeg("De verbinding viel weg. Probeer het zo opnieuw."); }
    knop.disabled = false;
  };
}
