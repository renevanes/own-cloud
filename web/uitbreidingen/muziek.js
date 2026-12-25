import { icoon } from "/shared/iconen.js";
import { lager, luister, naarBase64, wav } from "/shared/geluid.js";
import { dagKort, maakBasis } from "/shared/persoonlijk.js";

const SECONDEN = 10;
/** Welk nummer is dit? (src/persoonlijk/muziek.ts) */
function maakMuziek({ root, api, esc, melding }) {
  const b = maakBasis({ root, esc }); let st = null, bezig = null;
  const naam = (x) => [x.artiest, x.titel].filter(Boolean).join(" - ");

  function teken() {
    if (bezig) return b.teken(`${b.kop("Muziek herkennen")}<section class="ps-kaart ps-bezig" role="status"><span class="ps-puls">${icoon("geluid")}</span><b>${bezig.zoekt ? "Even opzoeken…" : "Ik luister mee…"}</b>${bezig.zoekt ? "" : b.knop({ doe: "stop", icoon: "stop", tekst: "Stoppen" })}</section>`, { stop: () => klaar() });
    b.teken(`${b.kop("Muziek herkennen", { doe: "sleutel", icoon: "sleutel", naam: "Sleutel van AudD" })}
      <section class="ps-kaart">${st.sleutel ? `<p>Speelt er muziek? Houd je toestel in de buurt.</p><div class="row-actions">${b.knop({ doe: "luister", icoon: "geluid", tekst: "Welk nummer is dit?", vol: true })}</div>` : `<p>Voor het herkennen heb je een eigen sleutel van AudD nodig. Die maak je op <a href="https://dashboard.audd.io/" target="_blank" rel="noopener noreferrer">hun website</a>.</p><div class="row-actions">${b.knop({ doe: "sleutel", icoon: "sleutel", tekst: "Sleutel invullen", vol: true })}</div>`}</section>
      ${st.items.length ? b.bladen(st.items, (x) => b.rij({ id: x.id, icoon: "geluid", titel: naam(x), sub: esc([x.album, x.jaar, dagKort(x.gehoord)].filter(Boolean).join(" · ")) }), { boven: 400 }) : ""}`, { luister: neemOp, sleutel, open, _opnieuw: teken });
  }
  async function laad() { st = await api("/api/muziek"); if (!bezig) teken(); }
  async function klaar() { const o = bezig; bezig = null; clearTimeout(o?.klok); await o?.mic?.stop(); if (st) teken(); }
  async function neemOp() {
    const o = bezig = { stukken: [] }; teken();
    try {
      const mic = await luister((s) => o.stukken.push(s)); if (bezig !== o) return mic.stop(); o.mic = mic;
      await new Promise((r) => { o.klok = setTimeout(r, SECONDEN * 1000); }); if (bezig !== o) return;
      await mic.stop(); o.zoekt = true; teken();
      if (!o.stukken.some((s) => s.some((x) => Math.abs(x) > 0.002))) throw new Error("Ik hoorde niets. Staat de microfoon aan?");
      const l = lager(o.stukken, mic.hz, 22_050), r = await api("/api/muziek/herken", { method: "POST", body: { audio: naarBase64(wav(l.stukken, l.hz)) } });
      if (bezig === o) bezig = null; await laad(); if (r.gevonden) open(r.id); else melding("Dit nummer is niet herkend. Probeer het nog eens, dichter bij de muziek.");
    } catch (e) { if (bezig === o) await klaar(); melding(e.message); }
  }
  function open(id) {
    const x = st.items.find((y) => y.id === id); if (!x) return; const zoek = encodeURIComponent(`${x.artiest} ${x.titel}`);
    b.venster({ titel: esc(x.titel), weg: async () => { await api(`/api/muziek/${id}`, { method: "DELETE" }); await laad(); }, html: `<p><b>${esc(x.artiest)}</b>${x.album ? `<br>${esc([x.album, x.jaar].filter(Boolean).join(", "))}` : ""}</p><div class="row-actions"><a class="btn ghost" href="${esc(x.link || `https://www.youtube.com/results?search_query=${zoek}`)}" target="_blank" rel="noopener noreferrer">${icoon("speel")}<span>Beluisteren</span></a></div>` });
  }
  const sleutel = () => b.venster({ titel: "Sleutel van AudD", html: `<p>${st.sleutel ? "Er staat een sleutel. Vul een nieuwe in om hem te vervangen, of laat het veld leeg om hem weg te halen." : "Het opgenomen stukje van tien seconden gaat naar AudD, met jouw sleutel. Je cloud bewaart de opname niet."}</p><label>Sleutel<input name="sleutel" type="password" autocomplete="off" maxlength="200"></label>`,
    bewaar: async (f) => { await api("/api/muziek/sleutel", { method: "PUT", body: { sleutel: f.sleutel.value } }); await laad(); melding(st.sleutel ? "Sleutel bewaard." : "Sleutel weggehaald."); } });
  return { show: async () => { try { await laad(); } catch (e) { b.fout("Muziek herkennen", e); } }, leave: () => { if (bezig) klaar(); }, ververs: laad };
}
export const onderdeel = { maak: maakMuziek };
