/**
 * De Authenticator: de inlogcodes die elke halve minuut veranderen. Ze horen bij de logins van de Wachtwoordkluis; dit scherm laat alleen de codes zien.
 * Adressen: #authenticator, …/nieuw en …/keuzes. Een code bekijken of wijzigen gaat bij de login zelf (#wachtwoorden/<id>).
 */
import { logins, schil } from "./gedeeld.js";
import { keuzes } from "./keuzes.js";
import { past, passend, schoon, VOLGORDE, voorstel, wijzig } from "./login.js";
import { leesPlaatje } from "./qr.js";
import { bewaarvorm, leesQr, leesSleutel, reeks, vergeetSleutels } from "./totp.js";

const GEEN_QR = "Hier staat geen QR-code voor inlogcodes in. Maak de foto recht van voren, met de hele code in beeld.";

function maak(k) {
  const { main, $, esc, knop, icoon } = k, s = schil(k, "authenticator"), { naar, kop, zeg } = s;
  let zoek = "", blad = 0, open = new Set(), gelezen = null, plakker = null; // open = codes die je zelf liet zien; gelezen = wat er tot nu toe uit QR-codes kwam

  function lijst() {
    const keus = s.keus(), alles = logins(k).filter((i) => i.totp), meteen = keus.codeZien === "ja";
    main.innerHTML = `${kop("Authenticator", alles.length ? knop("keuzes", "instellingen", "Hoe het werkt") : "")}${alles.length > 6 ? `<input type="search" id="czoek" placeholder="Zoeken in je codes" aria-label="Zoeken in je codes" autocomplete="off" value="${esc(zoek)}">` : ""}<ul class="lijst"></ul><div id="bladen"></div>
      <div class="onder ww-plakt"><button type="button" id="logins">${icoon("sleutel")}Wachtwoorden</button><button type="button" class="primary" id="nieuw">${icoon("plus")}Toevoegen</button></div>`;
    if (alles.length <= 6) zoek = "";
    function teken() {
      const l = alles.filter((i) => !zoek || past(i, zoek)).sort(VOLGORDE[keus.codeVolgorde] ?? VOLGORDE.naam), per = k.perBlad(), bladen = Math.max(1, Math.ceil(l.length / per)); blad = Math.min(blad, bladen - 1);
      $(".lijst").innerHTML = l.slice(blad * per, (blad + 1) * per).map((i) => `<li><button type="button" class="regel ww-coderij" data-nu="${i.id}">${s.letter(i)}<span><b>${esc(i.naam)}</b><small>${esc(i.gebruiker || "Inlogcode")}</small></span><span class="ww-rechts">${s.code(i)}<small data-straks="${i.id}" hidden></small></span></button></li>`).join("")
        || `<li class="leeg">${icoon(alles.length ? "zoek" : "klok")}${alles.length ? "Niets gevonden." : "Hier staan straks de codes die je bij het inloggen moet invullen. Voeg er een toe met de QR-code van de website, of haal ze over uit je andere authenticator."}</li>`;
      $("#bladen").innerHTML = s.bladeren(blad, bladen); if (bladen > 1) { $("#vorige").onclick = () => { blad--; teken(); }; $("#volgende").onclick = () => { blad++; teken(); }; }
      main.querySelectorAll("[data-nu]").forEach((b) => (b.onclick = () => { const i = k.item(b.dataset.nu); if (!meteen && !open.has(i.id)) { open.add(i.id); s.loop(zichtbaar); } if (keus.codeTik === "openen") k.naar(`wachtwoorden/${i.id}`); else s.kopieerCode(i); }));
      s.loop(zichtbaar);
    }
    const zichtbaar = (id) => meteen || open.has(id);
    teken(); $("#terug").onclick = () => k.naar(""); $("#logins").onclick = () => k.naar("wachtwoorden"); $("#nieuw").onclick = () => { gelezen = null; naar("nieuw"); };
    if ($("#keuzes")) $("#keuzes").onclick = () => naar("keuzes"); if ($("#czoek")) $("#czoek").oninput = (e) => { zoek = e.target.value.trim(); blad = 0; teken(); };
  }

  // ───────── Toevoegen ─────────
  /** Teksten uit QR-codes. Google verdeelt veel codes over meer plaatjes; dan vragen we om het volgende. */
  function verwerk(teksten) {
    const l = teksten.map(leesQr).filter(Boolean); if (!l.length) throw new Error(GEEN_QR); gelezen ??= reeks(); for (const g of l) gelezen.erbij(g);
    if (!gelezen.klaar) return nieuw();
    if (!gelezen.accounts.length) { gelezen = null; throw new Error("Dit is een code met een teller. Die kan de Authenticator niet maken."); }
    const { accounts, kanNiet } = gelezen; gelezen = null; kiezen(accounts, kanNiet);
  }
  async function plaatjes(files) {
    const melding = $(".fout"), l = [...files].filter((f) => f.type.startsWith("image/")); if (!l.length || !melding) return; melding.textContent = "QR-code zoeken…"; k.actief();
    try { const uit = []; for (const f of l) uit.push(...await leesPlaatje(f)); if (melding.isConnected) verwerk(uit); } catch (err) { if (melding.isConnected) melding.textContent = err.message; }
  }
  function nieuw(fout = "") {
    const deel = gelezen ? `<p class="bezig" role="status">${gelezen.binnen} van ${gelezen.totaal} QR-codes gelezen. Kies nu de volgende.</p>` : `<p class="muted">Laat op de website of in je andere authenticator de QR-code zien.${k.inApp ? "" : " Een schermafbeelding kun je hier ook plakken of heen slepen."}</p>`;
    main.innerHTML = `${kop("Code toevoegen")}${deel}<div class="ww-twee">${k.inApp ? `<button type="button" class="primary" id="foto">${icoon("camera")}Foto maken</button>` : ""}<button type="button" class="${k.inApp ? "" : "primary"}" id="beeld">${icoon("foto")}Foto kiezen</button></div>
      <form class="invul" novalidate><p class="muted ww-of">Of vul de sleutel in die de website erbij laat zien.</p><label>Sleutel<input name="totp" maxlength="4000" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Bijvoorbeeld JBSW Y3DP EHPK 3PXP"></label><label>Website of dienst<input name="naam" maxlength="200" autocomplete="off" placeholder="Bijvoorbeeld Bibliotheek"></label><label>Gebruikersnaam of mailadres<input name="gebruiker" maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <p class="fout" role="alert">${esc(fout)}</p><div class="onder"><button type="button" id="ander">${icoon("download")}Uit een bestand</button><button class="primary">Verder</button></div></form>`;
    $("#terug").onclick = () => { gelezen = null; naar(); }; $("#ander").onclick = () => k.naar("wachtwoorden/binnenhalen");
    if ($("#foto")) $("#foto").onclick = async () => plaatjes(await k.kiesBestand({ soorten: "image/*", camera: true })); $("#beeld").onclick = async () => plaatjes(await k.kiesBestand({ soorten: "image/*", meer: true }));
    k.formulier($("form"), async (e) => {
      const t = e.totp.value.trim(); if (/^otpauth(-migration)?:/i.test(t) && leesQr(t)) return verwerk([t]);
      const totp = bewaarvorm(leesSleutel(t)); if (!totp) throw new Error("Deze sleutel klopt niet. Kopieer hem nog eens van de website."); if (!e.naam.value.trim()) throw new Error("Vul in van welke website of dienst deze code is");
      kiezen([{ naam: e.naam.value.trim(), gebruiker: e.gebruiker.value.trim(), totp }], 0);
    });
    plakker?.(); const plak = (e) => { const l = e.clipboardData?.files; if (l?.length) { e.preventDefault(); plaatjes(l); } }, sleep = (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); plaatjes(e.dataTransfer.files); } };
    document.addEventListener("paste", plak); main.addEventListener("drop", sleep); plakker = () => { document.removeEventListener("paste", plak); main.removeEventListener("drop", sleep); plakker = null; };
  }
  /** Bij welke login een code hoort: het voorstel staat al klaar, en je kunt het wijzigen. */
  function kiezen(accounts, kanNiet) {
    plakker?.(); const alle = logins(k), zonder = alle.filter((i) => !i.totp).sort(VOLGORDE.naam), plan = voorstel(alle, accounts).map((v) => ({ ...v, doel: v.alEr ? "niet" : v.bij?.id ?? "nieuw" })); let vel = 0;
    const keuze = (v) => { const past_ = new Map([...(v.bij ? [v.bij] : []), ...passend(alle, v.account), ...(plan.length === 1 ? zonder : [])].map((i) => [i.id, i])); return s.opties([["nieuw", "Als nieuwe login"], ...[...past_.values()].map((i) => [i.id, `Bij ${[i.naam, i.gebruiker].filter(Boolean).join(", ")}`]), ["niet", "Niet overnemen"]], v.doel); };
    main.innerHTML = `${kop(plan.every((v) => v.alEr) ? "Deze code heb je al" : plan.length === 1 ? "Waar hoort deze code bij?" : `${plan.length} codes gevonden`)}<div class="ww-plan"></div><div id="bladen"></div>${kanNiet ? `<p class="muted">${kanNiet === 1 ? "1 code werkt met een teller. Die kan niet mee." : `${kanNiet} codes werken met een teller. Die kunnen niet mee.`}</p>` : ""}<p class="fout" role="alert"></p><div class="onder"><button type="button" class="primary" id="zet">${plan.every((v) => v.alEr) ? "Klaar" : "Opslaan"}</button></div>`;
    const teken = () => {
      const per = 5, bladen = Math.ceil(plan.length / per);
      $(".ww-plan").innerHTML = plan.slice(vel * per, (vel + 1) * per).map((v, x) => { const n = vel * per + x, wie = `<b>${esc(v.account.naam)}</b>${v.account.gebruiker ? ` <span class="muted">${esc(v.account.gebruiker)}</span>` : ""}`; return v.alEr ? `<div class="ww-doel"><span>${wie}</span><small class="muted">Staat al in je Authenticator.</small></div>` : `<label class="ww-doel"><span>${wie}</span><select data-plan="${n}">${keuze(v)}</select></label>`; }).join("");
      $("#bladen").innerHTML = s.bladeren(vel, bladen); if (bladen > 1) { $("#vorige").onclick = () => { vel--; teken(); }; $("#volgende").onclick = () => { vel++; teken(); }; } main.querySelectorAll("[data-plan]").forEach((b) => (b.onchange = () => { plan[b.dataset.plan].doel = b.value; }));
    };
    teken(); $("#terug").onclick = () => nieuw();
    $("#zet").onclick = async (e) => {
      const b = e.currentTarget, doen = plan.filter((v) => v.doel !== "niet"); if (!doen.length) return naar(); b.disabled = true;
      try {
        const bezet = new Set(), max = Number(s.keus().versies), schrijf = doen.map((v) => { const i = v.doel === "nieuw" ? null : k.item(v.doel); if (i && bezet.has(i.id)) throw new Error(`Bij ${i.naam} heb je twee codes gekozen. Een login heeft er één.`); if (i) bezet.add(i.id); return { oud: i, inhoud: i ? wijzig(i, { totp: v.account.totp }, { max }) : wijzig(null, schoon({ ...v.account, sites: [] })) }; });
        const mis = await k.schrijfVeel(schrijf); naar(); zeg(mis ? "Niet alles lukte: er was iets intussen gewijzigd. Probeer het nog eens." : schrijf.length === 1 ? "De code staat erbij" : `${schrijf.length} codes staan erbij`);
      } catch (err) { b.disabled = false; $(".fout").textContent = err.message; }
    };
  }

  function toon([a]) { s.stop(); plakker?.(); if (a === "nieuw") return nieuw(); if (a === "keuzes") return keuzes(k, s, "codes"); lijst(); }
  return { toon, weg: () => { s.stop(); plakker?.(); open = new Set(); }, dicht: () => { s.stop(); plakker?.(); open = new Set(); gelezen = null; zoek = ""; s.zeg(""); vergeetSleutels(); } };
}

export const deel = { id: "authenticator", naam: "Authenticator", icoon: "klok", soorten: [], onderdeel: "authenticator", maak };
