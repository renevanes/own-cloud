import { icoon } from "/shared/iconen.js";
import { tekenvlak } from "/shared/tekenvlak.js";
import { dag } from "./dagen.js";

/** De vensters van Ondertekenen: iemand erbij, de link doorgeven, zelf tekenen, hoe lang en met een code, de instellingen, en wat zo'n handtekening waard is. */
const duur = (hooguit, nu) => { const l = [7, 14, 30, 60, 90].filter((n) => n <= hooguit); for (const n of [nu, l.length ? null : hooguit]) if (n && !l.includes(n)) l.push(n); return l.sort((a, b) => a - b); };
const dagen = (hooguit, nu, standaard) => `<label>Hoe lang werkt de link?<select name="dagen"><option value="">${standaard === 1 ? "Zoals bij al je links (1 dag)" : `Zoals bij al je links (${standaard} dagen)`}</option>${duur(hooguit, nu).map((n) => `<option value="${n}" ${n === nu ? "selected" : ""}>${n === 1 ? "1 dag" : `${n} dagen`}</option>`).join("")}</select></label>`;
const kaal = ({ id, naam, mail, ik, veld }) => ({ id, naam, mail, ik, veld });
const zetMensen = async (ctx, s, mensen) => ctx.klaar(await ctx.zet(`/${s.id}`, "PUT", { mensen: mensen.map(kaal) }));

/** Wat zo'n handtekening juridisch waard is. Nagezocht op 28-12-2026: eIDAS (910/2014) artikel 25 en 26, en BW 3:15a. */
export function waard({ ds }) {
  ds.venster(`<h3>Wat is deze handtekening waard?</h3><p>Dit is een gewone elektronische handtekening. Voor de meeste afspraken is dat genoeg. Een rechter mag hem niet weigeren alleen omdat hij digitaal is.</p>
    <p><b>Zegt iemand later: dat was ik niet?</b> Dan moet jij laten zien dat het die persoon wel was. De bewijspagina in de pdf helpt daarbij, en een code die je apart doorgeeft maakt dat bewijs sterker. Bewaar ook de berichten waarmee je de link stuurde.</p>
    <p><b>Gebruik dit niet voor</b> een huis of hypotheek, een testament, of iemand die privé borg staat.</p>
    <p class="muted te-klein">Niemand controleert een identiteitsbewijs. Een gekwalificeerde handtekening, die altijd telt als een op papier, loopt via een erkend bedrijf en zit hier niet in. Dit is geen juridisch advies: gaat het om veel geld, vraag het dan een jurist.</p>`);
  ds.dlg.scrollTop = 0; ds.dlg.firstChild.scrollTop = 0;
}

export function persoon(ctx, s, i = -1) {
  const m = s.mensen[i], nieuw = !m;
  const form = ctx.ds.venster(`<h3>${nieuw ? "Iemand erbij" : m.ik ? "Jijzelf" : "Wie ondertekent?"}</h3><label>Naam<input name="naam" required maxlength="100" autocomplete="off" value="${ctx.esc(m?.naam ?? "")}"></label>${m?.ik ? "" : `<label>Mailadres (mag leeg blijven)<input name="mail" type="email" maxlength="200" autocomplete="off" value="${ctx.esc(m?.mail ?? "")}"><small>Komt op de bewijspagina te staan. Wij mailen niets.</small></label>`}${nieuw ? "" : `<button type="button" class="ghost te-weg">${icoon("prullenbak")}Hoeft niet te tekenen</button>`}`, async (f) => {
    const deze = { ...(m ?? { veld: null, ik: false }), naam: f.naam.value.trim(), mail: f.mail?.value.trim() ?? "" }; await zetMensen(ctx, s, nieuw ? [...s.mensen, deze] : s.mensen.map((x) => (x === m ? deze : x)));
  });
  const weg = form.querySelector(".te-weg"); if (weg) weg.onclick = () => { ctx.ds.dlg.close(); void ctx.probeer(() => zetMensen(ctx, s, s.mensen.filter((x) => x !== m))); };
  form.elements.naam.focus();
}

export function opties(ctx, s) {
  const ik = s.mensen.some((m) => m.ik);
  ctx.ds.venster(`<h3>Hoe het gaat</h3><label>Naam van het stuk<input name="titel" required maxlength="200" autocomplete="off" value="${ctx.esc(s.titel)}"></label>${dagen(s.hooguit, s.dagenKeus, s.dagen)}
    <label>Taal van de pagina voor de ander<select name="taal"><option value="nl">Nederlands</option><option value="en" ${s.taal === "en" ? "selected" : ""}>Engels</option></select></label>
    <label class="check"><input type="checkbox" name="code" ${s.code ? "checked" : ""}> Met een code van zes cijfers</label><p class="muted te-klein">De code geef je apart door, bijvoorbeeld aan de telefoon. Dat maakt het bewijs sterker.</p>
    <label class="check"><input type="checkbox" name="ik" ${ik ? "checked" : ""} ${s.tekst ? "disabled" : ""}> Ik teken zelf ook</label>
    <label>Bericht op de pagina (mag leeg blijven)<textarea name="bericht" rows="2" maxlength="2000" placeholder="Bijvoorbeeld Zoals besproken. Bel me als iets niet klopt.">${ctx.esc(s.bericht)}</textarea></label>`, async (f) => {
    const mensen = f.ik.checked === ik ? undefined : f.ik.checked ? [...s.mensen, { naam: ctx.me().name ?? "", mail: "", ik: true, veld: null }] : s.mensen.filter((m) => !m.ik);
    ctx.klaar(await ctx.zet(`/${s.id}`, "PUT", { titel: f.titel.value, dagen: f.dagen.value ? Number(f.dagen.value) : null, taal: f.taal.value, code: f.code.checked, bericht: f.bericht.value, ...(mensen ? { mensen: mensen.map(kaal) } : {}) }));
  });
}

export async function instellen(ctx) {
  const k = await ctx.zet("/keuzes");
  ctx.ds.venster(`<h3>Ondertekenen instellen</h3><p class="muted">Zo begint een nieuw stuk. Per stuk kun je het nog anders kiezen.</p>${dagen(k.hooguit, k.dagen, k.standaard)}
    <label class="check"><input type="checkbox" name="code" ${k.code ? "checked" : ""}> Met een code van zes cijfers</label><label class="check"><input type="checkbox" name="ik" ${k.ik ? "checked" : ""}> Ik teken zelf ook</label>
    <button type="button" class="link te-waard" data-geen-icoon>Wat is zo'n handtekening waard?</button>`, async (f) => { await ctx.zet("/keuzes", "PUT", { dagen: f.dagen.value ? Number(f.dagen.value) : null, code: f.code.checked, ik: f.ik.checked }); ctx.melding("Bewaard."); });
  ctx.ds.dlg.querySelector(".te-waard").onclick = () => waard(ctx);
}

/** De link van één persoon, met een tekst om te sturen. De code staat er los onder, want die hoort niet in hetzelfde bericht. */
export function doorgeven(ctx, s, m) {
  const { ds, esc, zet, melding } = ctx, open = s.status === "open" && m.status === "wacht", kopie = async (t, zin) => { await navigator.clipboard.writeText(t); melding(zin); };
  const form = ds.venster(`<h3>${`Link voor ${esc(m.naam)}`}</h3>${m.werkt && m.link ? `<label>Dit kun je sturen<textarea name="tekst" rows="6" class="te-bericht">${esc(m.tekst)}</textarea></label>
    <div class="te-knoppen"><button type="button" class="primary" data-d="tekst">${icoon("kopieer")}Bericht kopiëren</button>${navigator.share ? `<button type="button" class="ghost" data-d="deel">${icoon("delen")}Versturen</button>` : ""}<button type="button" class="ghost" data-d="link">${icoon("link")}Alleen de link</button></div>
    ${m.code ? `<div class="te-code"><span>Code<b>${`${m.code.slice(0, 3)} ${m.code.slice(3)}`}</b></span><button type="button" class="ghost" data-d="code">${icoon("kopieer")}Kopiëren</button><small>Geef deze apart door, bijvoorbeeld aan de telefoon. Stuur hem niet mee met de link.</small></div>` : ""}<p class="muted te-klein">${`Werkt tot en met ${dag(m.tot)}. Wij mailen niets.`}</p>` : `<p>${open ? "Deze persoon heeft nu geen link die werkt." : "Deze link werkt niet meer."}</p>`}
    ${open ? `<div class="te-knoppen"><button type="button" class="ghost" data-d="nieuw">${icoon("herhaal")}Nieuwe link</button>${m.werkt ? `<button type="button" class="ghost" data-d="dicht">${icoon("sluit")}Link stoppen</button>` : ""}</div>` : ""}`);
  const opnieuw = (r, zin) => { ctx.klaar(r); melding(zin); const n = r.mensen.find((x) => x.id === m.id); if (n?.werkt) doorgeven(ctx, r, n); else ds.dlg.close(); }, wacht = `/${s.id}/mensen/${m.id}/link`;
  const doe = {
    tekst: () => kopie(form.elements.tekst.value, "Het bericht is gekopieerd."), link: () => kopie(m.link, "De link is gekopieerd."), code: () => kopie(m.code, "De code is gekopieerd."), deel: () => navigator.share({ title: s.titel, text: form.elements.tekst.value }).catch(() => {}),
    nieuw: async () => { if (m.werkt && !confirm("De oude link werkt dan meteen niet meer. Doorgaan?")) return; opnieuw(await zet(wacht, "POST", {}), "Er is een nieuwe link. Geef hem zelf door."); },
    dicht: async () => { if (!confirm("Deze persoon kan het dan niet meer openen of ondertekenen, tot je een nieuwe link maakt. Doorgaan?")) return; opnieuw(await zet(wacht, "DELETE"), "De link werkt niet meer."); },
  };
  form.onclick = (e) => { const b = e.target.closest("[data-d]"); if (b) doe[b.dataset.d]().catch((err) => { form.querySelector(".error").textContent = err.message; }); };
}

export function zelfTekenen(ctx, s) {
  const ik = s.mensen.find((m) => m.ik); let typen = false;
  const form = ctx.ds.venster(`<h3>Zelf ondertekenen</h3><label>Je naam<input name="naam" required maxlength="100" autocomplete="name" value="${ctx.esc(ik.naam)}"></label><div class="te-vlak"></div><p class="muted te-getypt" hidden>Je getypte naam is je handtekening.</p><button type="button" class="link te-wissel">Liever je naam typen</button><label class="check"><input type="checkbox" required> Ik heb dit gelezen en ik onderteken het</label>`, async (f) => {
    if (!typen && hand.leeg()) throw new Error("Zet eerst je handtekening, of kies ervoor om je naam te typen.");
    const r = await ctx.zet(`/${s.id}/teken`, "POST", { naam: f.naam.value, lijnen: typen ? null : hand.lijnen(), versie: s.versie }); ctx.klaar(r); ctx.melding(r.status === "klaar" ? "Iedereen heeft ondertekend. De getekende pdf staat klaar." : "Jij hebt ondertekend.");
  }, { knop: "Ondertekenen" });
  const vlak = form.querySelector(".te-vlak"), wissel = form.querySelector(".te-wissel"), hand = tekenvlak(vlak);
  wissel.onclick = () => { typen = !typen; vlak.hidden = typen; form.querySelector(".te-getypt").hidden = !typen; wissel.textContent = typen ? "Liever tekenen" : "Liever je naam typen"; };
  ctx.ds.dlg.querySelector("h3").tabIndex = -1; ctx.ds.dlg.querySelector("h3").focus(); // geen toetsenbord over het tekenvlak
}
