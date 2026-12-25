// Klussen (meedenken, overzetten, bouwen) en het collectief van je aanbieder (src/broker/samen).
const eur = (v) => "€ " + String(v).replace(".", ",");
const kwart = (n) => (n === 1 ? "1 kwartier" : `${n} kwartieren`);
const SOORT = [["meedenken", "Meedenken over een vraag, ook buiten je cloud"], ["overzetten", "Mail, foto's of bestanden laten overzetten"], ["bouwen", "Iets laten bouwen wat er nog niet is"]];

/** `g`: api, esc, busy, fail, day en openCheckout van de console. */
export async function samenPaneel(box, g) {
  const { api, esc, busy, fail, day } = g;
  let r;
  try { r = await api("/api/dienst/samen"); } catch (err) { return fail(err); }
  let tab = r.klussen ? "klussen" : "collectief", open = null;
  const doe = async (knop, body) => {
    try {
      const uit = await busy(knop, () => api("/api/dienst/samen", { method: "POST", body }));
      if (uit.checkoutUrl) return g.openCheckout(uit.checkoutUrl);
      r = uit; teken();
    } catch (err) { fail(err); }
  };

  function klusHtml(k) {
    const loopt = k.stand === "akkoord";
    return `<div class="panel"><b>${esc(k.titel)}</b><span class="muted">${esc(k.soortLabel)} · ${esc(k.statusLabel)}</span>
      ${k.voorstel ? `<p style="margin:0;white-space:pre-wrap">${esc(k.voorstel)}</p>` : ""}
      ${k.hooguit && k.stand !== "betaald" ? `<p style="margin:0">${k.reken === "vast" ? `Vaste prijs: <b>${eur(k.hooguit)}</b>, met btw.` : `Hooguit <b>${eur(k.hooguit)}</b> met btw: ${kwart(k.kwartieren)} van ${eur(k.perKwartier)}. Je betaalt alleen de tijd die nodig was.`}</p>` : ""}
      ${k.uren.length ? `<ul class="items">${k.uren.map((u) => `<li><b>${esc(u.wat)}</b><span class="sub">${day(u.dag)} · ${kwart(u.kwartieren)}</span></li>`).join("")}</ul>` : ""}
      ${loopt && k.totNu !== null && k.uren.length ? `<p class="muted" style="margin:0">Tot nu toe ${eur(k.totNu)}.</p>` : ""}
      ${k.vanaf ? `<p class="muted" style="margin:0">Het werk begint op zijn vroegst op ${day(k.vanaf)}, na je bedenktijd.</p>` : ""}
      ${k.meer ? `<div class="note"><b>Er is meer tijd nodig</b><br>${esc(k.meer.reden)}<br>Het wordt dan hooguit ${eur(k.meer.hooguit)}.<div class="actions"><button class="btn primary" data-doe="klus-meer">Akkoord</button><button class="btn" data-doe="klus-niet-meer">Nee</button></div></div>` : ""}
      ${k.stand === "aangeboden" ? `<label class="check"><input type="checkbox" id="kmeteen"><span>Begin meteen. Bedenk ik me binnen 14 dagen, dan betaal ik wat er al gedaan is.</span></label><p class="muted" style="margin:0"><small>Zonder vinkje begint het werk na 14 dagen. Het voorstel geldt tot en met ${day(k.geldigTot)}.</small></p>` : ""}
      ${k.stand === "klaar" ? `<p style="margin:0">Te betalen: <b>${eur(k.teBetalen)}</b>, met btw.</p>` : ""}
      <div class="actions" style="margin:0">
        ${k.stand === "aangeboden" ? `<button class="btn primary" data-doe="klus-akkoord">Akkoord, ik betaal hiervoor</button>` : ""}
        ${k.stand === "klaar" ? `<button class="btn primary" data-doe="klus-betaal">Betalen</button>` : ""}
        ${["gevraagd", "aangeboden"].includes(k.stand) || (loopt && !k.gestopt) ? `<button class="btn" data-doe="klus-stop">${k.stand === "aangeboden" ? "Nee, bedankt" : loopt ? "Stoppen" : "Intrekken"}</button>` : ""}
      </div></div>`;
  }
  function klussenHtml(s) {
    const k = s.lijst.find((x) => x.id === open);
    if (k) return `<p style="margin:0"><button class="link" data-open="">Alle klussen</button></p>${klusHtml(k)}`;
    return `${s.lijst.length ? `<ul class="items">${s.lijst.map((x) => `<li><b>${esc(x.titel)}</b><span class="sub">${esc(x.statusLabel)}${x.teBetalen && x.stand === "klaar" ? ` · ${eur(x.teBetalen)}` : ""}</span><span class="end"><button class="link" data-open="${esc(x.id)}">Openen</button></span></li>`).join("")}</ul>` : ""}
      ${s.aan ? `<form class="fields" id="kf"><p style="margin:0">Je krijgt eerst een voorstel met een prijs. Er begint niets voordat jij akkoord geeft, en je betaalt als het klaar is.</p>
        <fieldset class="radios">${SOORT.map(([id, t], i) => `<label class="check"><input type="radio" name="soort" value="${id}" ${i ? "" : "checked"}> ${t}</label>`).join("")}</fieldset>
        <label>Waar gaat het over<input name="titel" maxlength="120" required></label><label>Wat wil je<textarea name="tekst" rows="4" maxlength="5000" required></textarea></label>
        <p class="muted" style="margin:0"><small>${eur(s.perUur)} per uur met btw, gerekend per kwartier (${eur(s.perKwartier)}). Hulp bij storingen en vragen over je cloud zit in je pakket.</small></p>
        <div><button class="btn primary">Voorstel vragen</button></div></form>` : ""}`;
  }
  function wensHtml(w) {
    const kan = ["open", "gepland"].includes(w.stand);
    return `<li class="wens"><b>${esc(w.titel)}</b><span class="sub">${esc(w.tekst)}<br>${esc(w.statusLabel)} · ${w.stemmen === 1 ? "1 stem" : `${w.stemmen} stemmen`}${w.doel ? ` · ${eur(w.toegezegd)} van ${eur(w.doel)} toegezegd` : ""}${w.mijn ? `<br>Jij betaalt ${eur(w.mijn.bedrag)} mee als het af is.` : ""}${w.antwoord ? `<br>${esc(w.antwoord)}` : ""}</span>
      <span class="end">${r.collectief.lid && kan ? `<button class="link" data-wens="${w.gestemd ? "geen-stem" : "stem"}" data-id="${esc(w.id)}">${w.gestemd ? "Stem intrekken" : "Stem"}</button>${w.doel && !w.mijn ? `<button class="link" data-mee="${esc(w.id)}">Meebetalen</button>` : ""}` : ""}${w.mijn?.terug ? `<button class="link" data-wens="geen-bijdrage" data-id="${esc(w.id)}">Toch niet meebetalen</button>` : ""}</span></li>`;
  }
  const RIJ = [["klanten", "Klanten"], ["leden", "Leden"], ["ontvangen", "Ontvangen voor abonnementen"], ["kosten", "Geschatte kosten"], ["vergoeding", "Vergoeding"], ["vast", "Vaste lasten"], ["klussen", "Ontvangen voor klussen"], ["voordeel", "Inkoopvoordeel voor leden"]];
  function collectiefHtml(c) {
    return `<p style="margin:0">${c.uitleg ? esc(c.uitleg) : "Leden stemmen mee over wat er gebouwd wordt, kunnen samen een wens betalen en zien elk jaar de cijfers. Lid zijn is gratis en je kunt altijd stoppen."}</p>
      <p class="muted" style="margin:0"><small>${c.lid ? `Je bent lid sinds ${day(c.sinds)}. ` : ""}${c.leden === 1 ? "Er is 1 lid." : `Er zijn ${c.leden} leden.`} Het is een afspraak, geen vereniging of coöperatie.</small></p>
      ${c.lid ? "" : `<div><button class="btn primary" data-wens="lid">Lid worden</button></div>`}
      ${c.wensen.length ? `<h3>Wensen</h3><ul class="items">${c.wensen.map(wensHtml).join("")}</ul>` : ""}
      ${c.lid ? `<details class="kort"><summary>Zelf een wens insturen</summary><form class="fields" id="wf"><label>Wat mis je<input name="titel" maxlength="120" required></label><label>Uitleg<textarea name="tekst" rows="3" maxlength="2000" required></textarea></label><p class="muted" style="margin:0"><small>Je aanbieder bekijkt je wens eerst. Daarna zien andere leden hem, zonder je naam.</small></p><div><button class="btn">Insturen</button></div></form></details>
        ${c.jaren.map((j) => `<details class="kort geld"><summary>Cijfers van ${j.jaar}</summary><table><tbody>${RIJ.map(([k, n]) => `<tr><th scope="row">${n}</th><td>${["klanten", "leden"].includes(k) ? j[k] : eur(j[k])}</td></tr>`).join("")}</tbody></table>${j.toelichting ? `<p>${esc(j.toelichting)}</p>` : ""}<p class="muted"><small>Zonder btw. De kosten zijn een schatting.</small></p></details>`).join("")}
        <p style="margin:0"><button class="link" data-wens="geen-lid">Stoppen als lid</button></p>` : ""}`;
  }
  function teken() {
    const beide = r.klussen && r.collectief;
    box.innerHTML = `<div class="fields samen">${beide ? `<div class="actions" style="margin:0"><button class="btn${tab === "klussen" ? " primary" : ""}" data-tab="klussen">Klussen</button><button class="btn${tab === "collectief" ? " primary" : ""}" data-tab="collectief">Collectief</button></div>` : ""}
      ${tab === "klussen" && r.klussen ? klussenHtml(r.klussen) : r.collectief ? collectiefHtml(r.collectief) : ""}</div>`;
    const kf = box.querySelector("#kf"), wf = box.querySelector("#wf");
    if (kf) kf.onsubmit = (e) => { e.preventDefault(); doe(kf.querySelector("button"), { doe: "klus-vraag", soort: kf.soort.value, titel: kf.titel.value, tekst: kf.tekst.value }); };
    if (wf) wf.onsubmit = (e) => { e.preventDefault(); doe(wf.querySelector("button"), { doe: "wens", titel: wf.titel.value, tekst: wf.tekst.value }); };
    box.querySelectorAll("[data-tab]").forEach((b) => b.onclick = () => { tab = b.dataset.tab; teken(); });
    box.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => { open = b.dataset.open || null; teken(); });
    box.querySelectorAll("[data-doe]").forEach((b) => b.onclick = () => {
      const k = r.klussen.lijst.find((x) => x.id === open), d = b.dataset.doe;
      if (d === "klus-stop" && k.stand === "akkoord" && !confirm("Stoppen met deze klus?\n\nJe betaalt alleen wat er al gedaan is.")) return;
      doe(b, { doe: d, id: k.id, ...(d === "klus-akkoord" ? { hooguit: k.hooguit, meteen: box.querySelector("#kmeteen").checked } : {}) });
    });
    box.querySelectorAll("[data-wens]").forEach((b) => b.onclick = () => {
      if (b.dataset.wens === "geen-lid" && !confirm("Stoppen als lid?\n\nJe stemmen vervallen. Zeg je later toch ja, dan kun je gewoon weer lid worden.")) return;
      doe(b, { doe: b.dataset.wens, id: b.dataset.id });
    });
    box.querySelectorAll("[data-mee]").forEach((b) => b.onclick = () => {
      const li = b.closest("li"); li.querySelector("form")?.remove();
      li.insertAdjacentHTML("beforeend", `<form class="fields"><label>Hoeveel wil je meebetalen, in euro<input name="bedrag" inputmode="decimal" required></label><label class="check"><input type="checkbox" name="akkoord" required><span>Ik betaal dit als de wens af is. Tot het bouwen begint kan ik me bedenken.</span></label><div><button class="btn primary">Toezeggen</button></div></form>`);
      const f = li.querySelector("form");
      f.onsubmit = (e) => { e.preventDefault(); doe(f.querySelector("button"), { doe: "bijdrage", id: b.dataset.mee, bedrag: f.bedrag.value, akkoord: f.akkoord.checked }); };
    });
  }
  teken();
}
