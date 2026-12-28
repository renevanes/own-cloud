/** Je dienst: adressen, DNS en de server. */
import { icoon } from "/shared/iconen.js";
import { A_HELP, aStep } from "./aanbieder.js";
import { $, $$, api, busy, esc, eur, fieldInputs, formMsg, openBeheer, placeName, resultItems, time, uitleg } from "./basis.js";
import { zoneLimit } from "./hub-regels.js";
import { hubMsg, renderHub, sectionHead, wireVerhuis } from "./hub.js";
import { vouwKaders } from "./kort.js";
import { config, state } from "./stand.js";

export function hubAdressen(pane, a) {
  const x = a.hub.find((y) => y.id === "adressendienst");
  pane.innerHTML = `${sectionHead(a, "adressendienst")}
    <div>${uitleg(A_HELP.adressen)}</div>
    ${a.adressen ? `<p style="margin:0">Draait op <b>${esc(a.adressen.host)}</b> met de gedeelde zone <b>${esc(a.adressen.zone)}</b>.</p>` : `<p style="margin:0">Draait nu niet op de server van je Dienst.</p>`}
    ${x?.link ? `<div><button class="btn" id="hAdrOpen">Uitgegeven adressen bekijken ${icoon("extern", "klein ext")}</button></div>` : ""}
    <form class="fields panel" id="hf" data-titel="Aan, uit en instellingen">
      <label class="check"><input type="checkbox" name="adrAan" ${a.adressen ? "checked" : ""}> De gratis-adressendienst draait op de server van mijn Dienst</label>
      <div class="row"><label>Gedeelde zone<input name="adrZone" value="${esc(a.adressen?.zone ?? a.defaultAdressenZone ?? "")}" placeholder="Bijv. eigencloud.nl" autocapitalize="off" spellcheck="false"></label>
        <label>deSEC-token voor die zone<input name="adrToken" value="${esc(a.adressen?.desecToken ?? "")}" autocomplete="off" autocapitalize="off" spellcheck="false"></label></div>
      <label>Adres van de adressendienst<input name="adrHost" value="${esc(a.adressen?.host ?? a.defaultAdressenHost ?? "")}" autocapitalize="off" spellcheck="false"></label>
      <p class="note warn" style="margin:0">Aan- of uitzetten, of een ander adres, gaat in na <b>Opnieuw opzetten</b> (Server en back-ups).</p>
      <ul class="results" id="adrChecks"></ul>
      <p class="msg"></p><div><button class="btn primary">Opslaan</button></div></form>`;
  $("#hAdrOpen")?.addEventListener("click", () => openBeheer(x.link));
  zoneLimit(pane, a);
  vouwKaders(pane);
  $("#hf").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await busy($("button.primary", f), () => f.adrAan.checked
        ? api("/api/aanbieder/adressen", { method: "POST", body: { zone: f.adrZone.value, desecToken: f.adrToken.value, host: f.adrHost.value } })
        : api("/api/aanbieder/adressen", { method: "POST", body: { aan: false } }));
      if (!r.ok) { $("#adrChecks").innerHTML = resultItems(r.checks); return formMsg(f, "Zo kan het nog niet: pas aan wat rood is."); }
      renderHub("aanbieder/adressendienst", { ok: true, text: "Opgeslagen. Het gaat in na Opnieuw opzetten." });
    } catch (err) { formMsg(f, err.message); }
  };
}

/** De DNS-aanbieders, met wat de console al weet (bewaarde velden, sleutels bij Accounts of van je cloud). */
/** "deSEC" in plaats van "deSEC (gratis, open source, Berlijn)". */
const dnsLabel = (id) => (state.offers.dns ?? []).find((o) => o.id === id)?.name.replace(/ \(.*\)$/, "") ?? id;
/** dienst.jouwbedrijf.nl → jouwbedrijf.nl (zoals defaultZone in aanbieder.ts). */
const zoneOf = (v) => {
  const h = String(v ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) return null;
  const p = h.split(".");
  return p.length > 2 ? p.slice(1).join(".") : h;
};

/** `urlInput`: het adresveld in dezelfde stap; het domein volgt dat zolang je het niet zelf wijzigt. */
export function dnsChooser(box, a, urlInput = null) {
  const offers = (state.offers.dns ?? []);
  const link = a.dnsLink;
  const initial = a.dnsKeuze ?? (a.cloudDns ? "cloud" : offers.some((o) => o.id === "desec") ? "desec" : "handmatig");
  const known = (o, key) => (link?.provider === o.id && link.fields.includes(key)) || !!config?.providers?.[o.id]?.[key]
    || (o.id === "desec" && key === "token" && !!a.accounts?.desecToken) || (o.id === "scaleway" && key === "secretKey" && !!a.accounts?.scalewaySecretKey);
  const hint = (o, key) => (link?.provider === o.id && link.fields.includes(key) ? "Bewaard; leeg laten = zo laten"
    : o.id === "desec" && key === "token" && a.accounts?.desecToken ? "Leeg laten: het deSEC-token van Accounts"
    : o.id === "scaleway" && key === "secretKey" && a.accounts?.scalewaySecretKey ? "Leeg laten: de Scaleway-sleutel van Accounts"
    : config?.providers?.[o.id]?.[key] ? "Leeg laten: de sleutel van je cloud" : "");
  box.innerHTML = `<h3 style="margin:0">Wie zet het adres in de DNS?</h3>${uitleg(A_HELP.dns)}
    <label>DNS<select name="dnsProv">
      ${a.cloudDns ? `<option value="cloud">Mijn eigen cloud (${esc(config?.domain ?? "")})</option>` : ""}
      ${offers.map((o) => `<option value="${esc(o.id)}">${esc(dnsLabel(o.id))}</option>`).join("")}
      <option value="handmatig">Ik zet het record zelf</option></select></label>
    <div class="fields" data-dnsf></div>`;
  const sel = $("select", box);
  sel.value = [...sel.options].some((o) => o.value === initial) ? initial : "handmatig";
  const draw = () => {
    const o = offers.find((x) => x.id === sel.value);
    $("[data-dnsf]", box).innerHTML = sel.value === "cloud" ? `<small class="muted">Je cloud zet het record zodra de server er is. Het adres moet dan onder ${esc(config?.domain ?? "het domein van je cloud")} vallen.</small>`
      : sel.value === "handmatig" ? `<small class="muted">Na het opzetten zie je welk A-record je bij je DNS-aanbieder moet zetten. Krijgt de server een ander IP-adres, dan pas je het zelf aan.</small>`
      : `${o.keyHelp ? `<small class="muted">${esc(o.keyHelp)}</small>` : ""}
        <label>Domein bij ${esc(dnsLabel(o.id))}<input name="dnsZone" value="${esc(link?.provider === o.id ? link.zone : a.defaultZone ?? zoneOf(urlInput?.value) ?? "")}" placeholder="Bijvoorbeeld jouwbedrijf.nl" autocapitalize="off" spellcheck="false"><small>Het domein waar het adres van je Dienst onder valt.</small></label>
        ${fieldInputs(o.fields, { optional: o.fields.every((fl) => fl.optional || known(o, fl.key)), placeholder: (k) => hint(o, k) })}`;
  };
  sel.onchange = draw;
  draw();
  urlInput?.addEventListener("input", () => {
    const z = $("[name=dnsZone]", box);
    if (z && !z.dataset.touched && !(link?.provider === sel.value)) z.value = zoneOf(urlInput.value) ?? "";
  });
  box.addEventListener("input", (e) => { if (e.target.name === "dnsZone") e.target.dataset.touched = "1"; });
  return {
    /** Bewaren als er iets te bewaren is; geeft het antwoord van POST /api/aanbieder/dns (of null). */
    async save() {
      const p = sel.value;
      const inputs = $$("[data-dnsf] input", box).filter((i) => i.name !== "dnsZone");
      const fields = Object.fromEntries(inputs.map((i) => [i.name, i.value]));
      const zone = $("[name=dnsZone]", box)?.value.trim() ?? "";
      const typed = inputs.some((i) => i.value.trim());
      if (p === initial && (p === "cloud" || p === "handmatig" || (link?.provider === p && !typed && zone === link.zone))) return null;
      return api("/api/aanbieder/dns", { method: "POST", body: { provider: p, zone, fields } });
    },
  };
}

export function hubServer(pane, a) {
  const h = a.hosting ?? {}, bk = a.backup ?? {}, d = a.dns ?? {}, l = a.dnsLink;
  const ht = a.hersteltest;
  const records = (l?.records ?? []).filter((r) => r.value);
  pane.innerHTML = `${sectionHead(a, "server")}
    <div class="panel" style="margin-top:0">
      <div><b>Server</b><br><span class="muted">${a.server ? `${esc(a.server.ipv4 ?? "")} bij ${esc(placeName(a.server))} (${esc(a.server.size)})${h.monthly != null ? `, ${esc(eur(h.monthly))} per maand` : ""}` : "Geen server: je Dienst is verwijderd."}</span>
        ${a.server && (h.provider !== a.server.provider || h.region !== a.server.region) ? `<br><small>Gekozen voor de volgende keer: ${esc(h.name)} in ${esc(h.city)}</small>` : ""}
        ${a.proef?.actief ? `<br><small>Op starttegoed bij ${esc(a.proef.naam)}${a.proef.eindTekst ? ` tot ${esc(a.proef.eindTekst)}` : ""}${a.proef.tegoedTekst ? `, tegoed ${esc(a.proef.tegoedTekst)}` : ""}. ${esc(a.proef.einde)}</small>` : ""}</div>
      <div class="actions" style="margin:0">${a.proef?.actief && a.server ? `<button class="btn${a.proef.waarschuwing ? " primary" : ""}" data-verhuis>Verhuizen naar een betaalde server</button>` : ""}<button class="btn" id="hMove">Andere aanbieder of regio</button><button class="btn" id="hAddr">Ander adres</button></div>
    </div>
    <div class="panel">
      <div><b>Adres en DNS</b><br><span class="muted">${esc((a.url ?? "").replace(/^https:\/\//, ""))} · ${d.mode === "eigen" ? `de console zet het record bij ${esc(dnsLabel(d.provider))} (${esc(d.zone)})` : d.mode === "cloud" ? "je cloud zet het record" : "je zet het record zelf"}</span></div>
      ${l?.error ? `<p class="msg err" style="margin:0">${esc(l.error)}</p>` : ""}
      ${records.length ? `<ul class="results">${records.map((r) => `<li>${esc(r.sub ? `${r.sub}.${l.zone}` : l.zone)} ${esc(r.type)} → ${esc(r.value)}</li>`).join("")}</ul>` : ""}
      ${l?.nameservers?.length && !/^[^.]+\.dedyn\.io$/.test(l.zone) ? `<small class="muted">Staat ${esc(l.zone)} nog niet bij deze DNS-aanbieder? Zet bij de partij waar je het domein hebt de nameservers op: ${esc(l.nameservers.join(", "))}.</small>` : ""}
      <form class="fields" id="hDns"><div id="hDnsBox" class="fields"></div><p class="msg"></p><div><button class="btn">DNS bewaren</button></div></form>
    </div>
    <div class="panel">
      <div><b>Back-ups</b><br><span class="muted">${bk.bucket ? `Elk uur, versleuteld, 30 dagen niet te wissen: ${esc(bk.bucket)} bij ${esc(bk.name)} (${esc(bk.regionLabel)})` : "Nog geen back-ups"}</span></div>
      ${ht ? `<p class="${ht.ok ? "" : "note warn"}" style="margin:0"><small>Hersteltest ${esc(time(ht.at))}: ${ht.ok ? "gelukt" : "niet gelukt"}${ht.backupAt ? `, back-up van ${esc(time(ht.backupAt))}` : ""}. ${esc(ht.detail)}</small></p>` : ""}
      <div class="actions" style="margin:0"><button class="btn" id="hTest" ${bk.bucket ? "" : "disabled"}>Hersteltest</button></div>
      <small class="muted">De hersteltest haalt de nieuwste back-up op, ontsleutelt hem en controleert de database. Er verandert niets aan je Dienst.</small>
      ${a.alleenDienst && bk.bucket ? `<small class="muted">Je kluis staat ook versleuteld in deze opslag (met je herstelsleutel). Op een nieuw toestel: <i>Ik heb al een Eigen Cloud</i>, je herstelsleutel en de sleutels van deze opslag.</small>` : ""}
    </div>
    <div class="panel">
      <div><b>Opnieuw opzetten of verwijderen</b><br><small class="muted">Opnieuw opzetten: de huidige server maakt een laatste back-up, een nieuwe server zet die terug en het adres gaat naar de nieuwe. Een paar minuten is je Dienst niet bereikbaar.</small></div>
      <div class="actions" style="margin:0"><button class="btn${a.wijzigingen === "opnieuw" || !a.server ? " primary" : ""}" id="hAgain">Opnieuw opzetten</button>${a.server ? `<button class="btn danger" id="hDel">Dienst verwijderen</button>` : ""}</div>
      <div id="hExtra"></div>
    </div>`;
  vouwKaders(pane, { open: a.wijzigingen === "opnieuw" || !a.server ? 3 : 0 });
  wireVerhuis(pane, a, () => renderHub("aanbieder/server", { ok: true, text: "Verhuisd. De nieuwe server start op; over een paar minuten is je Dienst weer bereikbaar." }));
  $("#hMove").onclick = () => aStep("server").catch((e) => hubMsg(e.message));
  $("#hAddr").onclick = () => aStep("adres").catch((e) => hubMsg(e.message));
  const dnsUi = dnsChooser($("#hDnsBox"), a);
  $("#hDns").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await busy($("#hDns button"), () => dnsUi.save());
      if (!r) return formMsg(e.target, "Niets gewijzigd.", true);
      renderHub("aanbieder/server", r.detail ? { ok: false, text: r.detail } : { ok: true, text: r.synced ? "Bewaard; de records staan erin." : "Bewaard." });
    } catch (err) { formMsg(e.target, err.message); }
  };
  $("#hTest").onclick = async (e) => {
    try { const r = await busy(e.target, () => api("/api/aanbieder/hersteltest", { method: "POST" })); renderHub("aanbieder/server", { ok: r.ok, text: r.ok ? "Hersteltest gelukt." : `Hersteltest mislukt: ${r.detail}` }); }
    catch (err) { hubMsg(err.message); }
  };
  $("#hAgain").onclick = async (e) => {
    if (!confirm(a.server ? "Je Dienst opnieuw opzetten op een nieuwe server?\n\nDe huidige server maakt eerst een laatste back-up; de nieuwe zet die terug. Een paar minuten is de Dienst niet bereikbaar." : "Je Dienst opnieuw opzetten?\n\nEr komt een nieuwe server die de laatste back-up terugzet.")) return;
    try {
      const r = await busy(e.target, () => api("/api/aanbieder/opzetten", { method: "POST" }));
      $("#hExtra").innerHTML = `<ul class="results">${resultItems(r.steps)}</ul>`;
      hubMsg("De nieuwe server start op; over een paar minuten is je Dienst weer bereikbaar.", true);
    } catch (err) { if (err.data?.steps) $("#hExtra").innerHTML = `<ul class="results">${resultItems(err.data.steps)}</ul>`; hubMsg(err.message); }
  };
  $("#hDel")?.addEventListener("click", () => {
    const host = (a.url ?? "").replace(/^https:\/\//, "");
    $("#hExtra").innerHTML = `<form class="fields" id="adf"><p class="note warn" style="margin:0">De server van je Dienst gaat weg. Je klanten kunnen dan niet meer inloggen, bestellen of betalen; hun clouds blijven wel draaien. Er komt eerst nog een laatste back-up; de back-ups blijven bewaard, zodat je de Dienst later terug kunt zetten.${d.mode === "eigen" ? " De console haalt ook de DNS-records weg." : ""}</p>
      <label>Typ <b>${esc(host)}</b> om te bevestigen<input name="confirm" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
      <div><button class="btn danger">Definitief verwijderen</button></div></form>`;
    $("#adf").onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const r = await busy($("#adf button"), () => api("/api/aanbieder/verwijderen", { method: "POST", body: { confirm: ev.target.confirm.value } }));
        renderHub("aanbieder/server", { ok: true, text: `Verwijderd.${r.finalBackup ? "" : " De laatste back-up lukte niet; de vorige blijft bewaard."}` });
      } catch (err) { formMsg(ev.target, err.message); }
    };
  });
}
