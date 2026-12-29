import { icoon } from "/shared/iconen.js";
import { ideeen, isAutomaat, isVraag, zinnen } from "/shared/mailidee.js";
import { INVULLEN, kern, vreemd } from "/shared/schrijfhulp.js";
import { tijd } from "/shared/weergave.js";
import { melding } from "./melding.js";
import { wanneer } from "./vandaag.js";

/** Wat je kunt antwoorden: één tik en hij schrijft het uit (src/assistent/klaartekst.ts). */
export const KEUZES = { ja: "Ja, dat is goed", nee: "Nee, dat lukt niet", moment: "Ander moment", vraag: "Meer weten", later: "Ik kom erop terug", dank: "Bedankt" };
export const TOON = { kort: "Kort", gewoon: "Gewoon", uitgebreid: "Uitgebreid" };

/**
 * De assistent stelt een antwoord voor op een geopende mail. Jij kiest wat je wilt zeggen, hij schrijft het uit, en het komt in het gewone
 * opstelvenster te staan. Versturen doe je daar zelf. Hij leest alleen dit gesprek (src/assistent/voorstel.ts).
 */
function createVoorstel({ api, esc, me, post, metTerugknop }, delen) {
  const dlg = document.createElement("dialog"); dlg.id = "voorstelDlg"; dlg.className = "dlg voorstel"; document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  let st = null; // het bericht waar het venster over gaat, met wat er tot nu toe geschreven is

  const mag = (m) => ["inbox", "archive"].includes(m.folder) && m.from_addr && !m.geblokkeerd && !m.nieuwsbrief?.manier && !isAutomaat(m.from_addr) && m.from_addr.toLowerCase() !== me()?.address?.toLowerCase() && delen.assistentgedrag.is("antwoord", "ja");
  const naam = "Antwoord voorstellen";

  /** `wat`: meteen een van de KEUZES uitschrijven. */
  async function open(m, wat) {
    const kan = await delen.assistent.kan(), vaste = kan ? await api("/api/mail/templates").catch(() => []) : [], vraag = zinnen(m.body_text ?? "").find((z) => isVraag(z));
    st = { m, kan, wat: null, tekst: "", rem: null, toon: delen.assistentgedrag.alles().toon };
    dlg.innerHTML = `<div class="row"><h2 class="grow">${naam}</h2><button type="button" class="ghost" data-dicht>Sluiten</button></div>
      <p class="voorstel-vraag"><b>${esc(m.from_name || m.from_addr)}</b> ${esc(vraag ?? m.subject ?? "")}</p><p class="voorstel-vrij muted" hidden></p>
      <div class="chips voorstel-keuzes" role="group" aria-label="Wat wil je antwoorden?">${Object.entries(KEUZES).map(([k, n]) => `<button type="button" data-wat="${k}" aria-pressed="false" data-geen-icoon>${n}</button>`).join("")}</div>
      ${kan ? `<form class="voorstel-zelf"><input name="eigen" maxlength="500" placeholder="Bijvoorbeeld: woensdag kan wel" aria-label="Wat hij erbij moet zeggen" autocomplete="off" enterkeyhint="go"><button class="primary icoonknop" aria-label="Schrijven">${icoon("schrijf")}</button></form>
      <div class="voorstel-hoe"><select name="toon" aria-label="Hoe lang">${Object.entries(TOON).map(([k, n]) => `<option value="${k}" ${k === st.toon ? "selected" : ""}>${n}</option>`).join("")}</select>${vaste.length ? `<select name="sjabloon" aria-label="Vast antwoord als basis"><option value="">Zonder vast antwoord</option>${vaste.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}</select>` : ""}</div>` : ""}
      <div class="voorstel-uit" aria-live="polite" hidden></div><p class="error" role="alert"></p>
      <p class="muted voorstel-uitleg"><small>${kan ? "Hij leest alleen deze mail en verstuurt niets. Dat doe je zelf, nadat je het hebt nagelezen." : "Je krijgt een vaste zin en verstuurt hem zelf. Met een eigen taalmodel schrijft hij ook uit wat je erbij wilt zeggen."}${kan ? "" : ` <a href="#instellingen/assistent">Taalmodel aanzetten</a>`}</small></p>
      <div class="voorstel-doen" hidden><p class="muted voorstel-let" hidden></p><div class="row"><button type="button" class="ghost" data-stop hidden>Stoppen</button><button type="button" class="ghost" data-opnieuw hidden>Opnieuw</button><button type="button" class="primary" data-gebruik hidden>Zet in mijn antwoord</button></div></div>`;
    dlg.showModal(); metTerugknop(dlg); void vrij(m); if (wat) void schrijf(wat);
  }

  /** Vraagt iemand of je dan kunt? Je agenda zegt het meteen. Dit rekent je toestel uit; het gaat niet naar het model. */
  async function vrij(m) {
    const p = ideeen({ tekst: m.body_text, onderwerp: m.subject, naam: m.from_name }, new Date(m.date)).find((x) => x.soort === "afspraak"); if (!p) return;
    const eind = p.eind ?? p.start + 36e5, lijst = await api(`/api/events?from=${p.start}&to=${eind}`).catch(() => null), el = $(".voorstel-vrij"); if (!lijst || !el || st?.m !== m) return;
    const dan = lijst.find((e) => !e.all_day && !delen.gezin.hidden(e.calendar_id) && e.occurrence_start < eind && e.occurrence_end > p.start);
    el.innerHTML = `${icoon("agenda", "klein")} ${dan ? `Je hebt dan al: ${esc(dan.title)}, ${tijd(dan.occurrence_start)} tot ${tijd(dan.occurrence_end)}` : `Je bent vrij: ${esc(wanneer({ ...p, eind }))}`}`; el.hidden = false;
  }

  const heel = (o) => [o.voor, kern(o.tekst), o.na].filter(Boolean).join("\n\n");
  function toon(bezig) {
    for (const [s, aan] of [["[data-stop]", bezig], ["[data-opnieuw]", !bezig && st.wat && !st.vast], ["[data-gebruik]", !bezig && st.tekst], [".voorstel-uit", bezig || st.tekst], [".voorstel-doen", bezig || st.wat], [".voorstel-uitleg", !bezig && !st.tekst]]) $(s).hidden = !aan;
    for (const b of dlg.querySelectorAll("[data-wat]")) b.setAttribute("aria-pressed", String(b.dataset.wat === st.wat));
  }
  async function schrijf(wat) {
    const hier = st, eigen = $("[name=eigen]")?.value.trim(), sjabloon = $("[name=sjabloon]")?.value; st.rem?.abort();
    if (wat === "zelf" && !eigen && !sjabloon) return $("[name=eigen]").focus();
    const rem = (st.rem = new AbortController()), nu = () => st === hier && st.rem === rem && dlg.open; Object.assign(st, { wat, tekst: "", vast: "" });
    const uit = $(".voorstel-uit"), let_ = $(".voorstel-let"); $(".error").textContent = ""; let_.hidden = true; uit.textContent = "Aan het lezen…"; uit.classList.add("muted"); toon(true); uit.scrollIntoView({ block: "nearest" });
    try {
      const o = await delen.assistent.schrijf({ id: st.m.id, wat, toon: $("[name=toon]")?.value ?? "gewoon", ...(eigen ? { eigen } : {}), ...(sjabloon ? { sjabloon } : {}) }, { rem, bij: (x) => { if (nu() && kern(x.tekst)) { uit.classList.remove("muted"); uit.textContent = st.tekst = heel(x); } } });
      if (!nu()) return;
      if (!o || !kern(o.tekst)) { st.tekst = ""; $(".error").textContent = "Er kwam geen voorstel. Probeer het opnieuw, of zeg er iets bij."; }
      else {
        uit.textContent = st.tekst = heel(o); st.vast = o.vast; const mis = o.vast ? [] : vreemd(kern(o.tekst), o.bron);
        // Een klein model bedenkt soms zelf een dag of tijd. Dat zie je hier, voordat het in je mail staat.
        let_.textContent = [mis.length ? `Kijk dit na, het staat niet in de mail: ${mis.slice(0, 4).join(", ")}.` : o.vast ? (st.kan ? "Zeg er hierboven iets bij, dan schrijft hij het uit." : "") : "Lees het na, een eigen model vergist zich soms.", INVULLEN.test(st.tekst) ? "Vul zelf in wat tussen haken staat." : ""].filter(Boolean).join(" "); let_.hidden = !let_.textContent;
      }
    } catch (err) { if (!nu()) return; if (!rem.signal.aborted) $(".error").textContent = err.message; }
    toon(false); if (!st.tekst) uit.hidden = true;
  }
  /** Sluiten en de stap van dit venster uit de geschiedenis halen; pas daarna mag het volgende venster open. */
  const dicht = () => new Promise((klaar) => { if (!dlg.open) return klaar(); addEventListener("popstate", () => klaar(), { once: true }); dlg.close(); });

  dlg.addEventListener("close", () => st?.rem?.abort());
  dlg.addEventListener("submit", (e) => { e.preventDefault(); void schrijf(st.wat ?? "zelf"); });
  dlg.addEventListener("change", (e) => { if (e.target.tagName === "SELECT" && (st.wat || e.target.name === "sjabloon" && e.target.value)) void schrijf(st.wat ?? "zelf"); });
  dlg.addEventListener("click", async (e) => {
    const naar = e.target.closest("a"); if (naar) { e.preventDefault(); await dicht(); location.hash = naar.hash; return; }
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
    if ("dicht" in d) return dlg.close();
    if (d.wat) return schrijf(d.wat);
    if ("stop" in d) return st.rem?.abort();
    if ("opnieuw" in d) return schrijf(st.wat);
    if (!("gebruik" in d)) return;
    const { m, tekst } = st, allen = m.has_others && delen.mailgedrag.is("antwoord", "allen");
    try { await dicht(); await post.antwoord(m, allen ? "replyAll" : "reply", tekst); } catch (err) { melding(err.message); }
  });

  return {
    open, mag,
    /** De knop in een geopend bericht; op de telefoon als icoon naast de afzender (lezen.js). */
    knop: (m) => (mag(m) ? `<button type="button" data-voorstel>${icoon("antwoord", "klein")} ${naam}</button>` : ""),
    klein: (m) => (mag(m) ? `<button type="button" class="ghost icoonknop" data-voorstel aria-label="${naam}">${icoon("schrijf")}</button>` : ""),
    tik(e, m) { if (!e.target.closest("[data-voorstel]")) return false; open(m).catch((err) => melding(err.message)); return true; },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createVoorstel };
