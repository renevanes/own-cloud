/** Aanbod: pakketten, prijzen en waar servers komen te staan. */
import { hulpAanbod } from "./apart.js";
import { beheerAanbod } from "./beheerd.js";
import { googleAanbod } from "./google.js";
import { microsoftAanbod } from "./microsoft.js";
import { $, $$, busy, confirmDlg, esc, euro, formObj, root, setMsg, toast } from "./basis.js";
import { gereedschap, rerender } from "./navigatie.js";
import { ovhServers } from "./ovhservers.js";
import { opslagAanbod } from "./ruimte.js";
import { api } from "./sessie.js";
import { derdeVak, koppelDerde } from "./zonderderde.js";

export async function aanbod() {
  const r = await api("/v1/admin/bundles");
  const bundleForm = (b) => `<form class="panel fields bundle" data-id="${esc(b.id)}" data-titel="${esc(b.title)} · ${esc(euro(b.monthly))}">
    <div class="row"><h3 style="margin:0">${esc(b.title)}</h3><span class="grow"></span><small class="muted">${b.orders === 1 ? "1 actieve klant" : `${b.orders} actieve klanten`}</small></div>
    <div class="row"><label>Naam<input name="title" value="${esc(b.title)}" required maxlength="60"></label><label>Prijs per maand (€, incl. btw)<input name="monthly" value="${esc(b.monthly.value)}" inputmode="decimal" required></label></div>
    <label>Omschrijving<textarea name="description" maxlength="400" style="min-height:70px">${esc(b.description)}</textarea></label>
    <div class="row"><label>Gebruikers inbegrepen<input name="users" type="number" min="1" max="1000" value="${b.includes.users}"></label>
      <label>Prijs per extra gebruiker (€ p/m, leeg = niet te koop)<input name="extra" value="${esc(b.extraUserMonthly?.value ?? "")}" inputmode="decimal"></label>
      <label>Opslag (GB)<input name="storageGb" type="number" min="0" value="${b.includes.storageGb}"></label></div>
    <p class="hint">Servers: ${b.placement.map((p) => `${esc(p.size)} (${p.provider && p.provider !== "scaleway" ? `${esc(PROVIDER_NAME[p.provider] ?? p.provider)} ` : ""}${esc(p.region)})`).join(", ")}. Geschatte kosten ${b.cost ? euro(b.cost.total) : "onbekend"} per maand; marge ${euro(b.margin)} excl. btw.</p>${derdeVak(b)}
    <div class="row"><button class="btn primary">Opslaan</button><button type="button" class="btn" data-place="${esc(b.id)}">Servers en opslag wijzigen</button>${b.orders ? "" : `<button type="button" class="btn danger" data-del="${esc(b.id)}">Verwijderen</button>`}</div><p class="msg"></p>
    <div class="placement" id="pl-${esc(b.id)}" hidden></div></form>`;
  root.innerHTML = `<h1>Aanbod</h1><p class="lead">Je bundels en prijzen. Een nieuwe prijs geldt voor nieuwe bestellingen; bestaande klanten houden hun bedrag tot ze zelf iets wijzigen, of tot je het herziet bij <a class="link" href="#/prijs">Prijs en herziening</a>.</p>
    <div class="fields">${r.bundles.map(bundleForm).join("")}</div>
    <h2>Clouds beheren voor klanten</h2><div id="beheerAanbod"></div><h2>Servers bij OVHcloud</h2><div id="ovhServers"></div><h2>Extra opslag</h2><div id="opslagExtra"></div><h2>Alleen hulp</h2><div id="alleenHulp"></div><h2>Inloggen bij Google</h2><div id="googleKnop"></div><h2>Een bedrijf overzetten van Microsoft 365</h2><div id="microsoftBedrijf"></div>
    <h2>Nieuwe bundel</h2><form class="panel fields" id="nb">
      <div class="row"><label>Code <small>(kleine letters, bijv. gezin)</small><input name="id" pattern="[a-z0-9][a-z0-9-]{0,31}" required></label><label>Naam<input name="title" required></label><label>Prijs (€ p/m)<input name="monthly" required inputmode="decimal"></label></div>
      <div class="row"><label>Gebruikers<input name="users" type="number" min="1" value="1"></label><label>Prijs extra gebruiker<input name="extra" inputmode="decimal"></label>
        <label>Servers en opslag zoals<select name="like">${r.bundles.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("")}</select></label></div>
      <div class="row"><button class="btn primary">Toevoegen</button></div><p class="msg" id="nbm"></p></form>`;
  await beheerAanbod(gereedschap, $("#beheerAanbod")); await ovhServers(gereedschap, $("#ovhServers")); await opslagAanbod(gereedschap, $("#opslagExtra")); await hulpAanbod(gereedschap, $("#alleenHulp")); await googleAanbod(gereedschap, $("#googleKnop")); await microsoftAanbod(gereedschap, $("#microsoftBedrijf"));
  const money = (v) => String(v ?? "").trim().replace(",", ".").replace(/^(\d+)$/, "$1.00").replace(/^(\d+\.\d)$/, "$10");
  $$("form.bundle").forEach((f) => f.onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(f);
    const body = { title: v.title, description: v.description, monthly: { value: money(v.monthly) }, includes: { users: Number(v.users), storageGb: Number(v.storageGb) }, extraUserMonthly: v.extra.trim() ? { value: money(v.extra) } : null };
    await busy(f.querySelector("button.primary"), async () => {
      try { await api(`/v1/admin/bundles/${f.dataset.id}`, { method: "PUT", body }); toast("Opgeslagen"); rerender(); } catch (err) { setMsg(f.querySelector(".msg"), err.message); }
    });
  });
  koppelDerde(r.bundles);
  let options = null;
  $$("[data-place]").forEach((btn) => btn.onclick = () => busy(btn, async () => {
    const b = r.bundles.find((x) => x.id === btn.dataset.place);
    const box = $(`#pl-${CSS.escape(b.id)}`);
    if (!box.hidden) { box.hidden = true; return; }
    options ??= await api("/v1/admin/placement");
    placementEditor(box, b, options);
    box.hidden = false;
  }));
  $$("[data-del]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Bundel verwijderen?", "Nieuwe klanten kunnen hem dan niet meer kiezen.", "Verwijderen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/bundles/${b.dataset.del}`, { method: "DELETE" }); rerender(); });
  });
  $("#nb").onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const like = r.bundles.find((b) => b.id === v.like);
    const body = { title: v.title, description: "", monthly: { value: money(v.monthly) }, includes: { ...like.includes, users: Number(v.users) }, extraUserMonthly: v.extra.trim() ? { value: money(v.extra) } : null, placement: like.placement, storage: like.storage };
    await busy(e.submitter, async () => {
      try { await api(`/v1/admin/bundles/${encodeURIComponent(v.id)}`, { method: "PUT", body }); toast("Toegevoegd"); rerender(); } catch (err) { setMsg($("#nbm"), err.message); }
    });
  };
}

export const PROVIDER_NAME = { scaleway: "Scaleway", upcloud: "UpCloud", hetzner: "Hetzner", ovh: "OVHcloud" };

/**
 * Waar de servers en de opslag van een bundel komen: per server de soort (gegevens of witness), de regio en het formaat
 * met de live prijs, bij Scaleway, UpCloud, Hetzner of OVHcloud (ook gemengd; de laatste drie zodra de Dienst er een token
 * voor heeft). Geldt voor nieuwe bestellingen; bestaande clouds blijven waar ze staan.
 */
function placementEditor(box, b, o) {
  const FLAG = (cc) => (/^[A-Z]{2}$/.test(cc ?? "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "");
  const rows = b.placement.map((p) => ({ kind: p.kind, provider: p.provider ?? "scaleway", region: p.region, size: p.size }));
  const provs = o.providers ?? [{ id: "scaleway", name: o.name, ready: true, error: o.error, regions: o.regions }];
  const provOf = (id) => provs.find((x) => x.id === id);
  const store = { replica: b.storage.find((x) => x.purpose === "replica")?.region ?? "nl-ams", backup: b.storage.find((x) => x.purpose === "backup")?.region ?? "fr-par", zuinig: !!b.storage.find((x) => x.purpose === "backup")?.zuinig };
  const sizesOf = (row) => provOf(row.provider)?.regions.find((x) => x.id === row.region)?.sizes ?? null;
  const fits = (s, kind) => kind !== "data" || s.ramGb >= o.rules.dataRamGb;
  const priceOf = (row) => sizesOf(row)?.find((s) => s.size === row.size)?.monthly ?? null;
  const where = (row) => `${row.provider}:${row.region}`;
  const errors = provs.filter((p) => p.ready && p.error).map((p) => `${esc(p.name)}: ${esc(p.error)}`);
  const later = provs.filter((p) => !p.ready && p.id !== "scaleway").map((p) => esc(p.name));
  const draw = () => {
    const total = rows.reduce((n, r) => (n === null || priceOf(r) === null ? null : n + priceOf(r)), 0);
    box.innerHTML = `<h4 style="margin:6px 0 0">Servers en opslag</h4>
      <p class="hint">Formaten en prijzen (per maand, excl. btw) komen live van de aanbieder.${errors.length ? ` Prijzen ophalen lukte niet bij ${errors.join("; ")}; je kunt de formaten zelf intypen.` : ""}${later.length ? ` ${later.join(" en ")} kun je kiezen zodra je het token van je Dienst invult (Aanbieder worden → Accounts).` : ""} Eén server is het goedkoopst, maar valt die uit, dan is de cloud even weg. Met twee servers met gegevens neemt de ander het over. Een witness bevestigt dat, of zonder witness de opslag. Een server met gegevens heeft ${o.rules.dataRamGb} GB geheugen of meer. Een wijziging geldt voor nieuwe bestellingen.</p>
      <div class="fields">${rows.map((row, i) => {
        const sizes = sizesOf(row);
        return `<div class="row prow" data-i="${i}">
          <label>Soort<select data-k="kind"><option value="data" ${row.kind === "data" ? "selected" : ""}>Gegevens</option><option value="witness" ${row.kind === "witness" ? "selected" : ""}>Witness</option></select></label>
          <label>Regio<select data-k="where">${provs.filter((p) => p.ready || p.id === row.provider).map((p) => `<optgroup label="${esc(p.name)}">${p.regions.map((g) => `<option value="${esc(`${p.id}:${g.id}`)}" ${`${p.id}:${g.id}` === where(row) ? "selected" : ""}>${FLAG(g.country)} ${esc(g.label)}</option>`).join("")}</optgroup>`).join("")}</select></label>
          <label>Formaat${sizes ? `<select data-k="size">${sizes.some((s) => s.size === row.size) ? "" : `<option value="${esc(row.size)}" selected>${esc(row.size)} (niet beschikbaar)</option>`}${sizes.filter((s) => fits(s, row.kind) || s.size === row.size).map((s) => `<option value="${esc(s.size)}" ${s.size === row.size ? "selected" : ""}>${esc(s.size)} · ${esc(s.label)}${s.traag ? ", langzamere schijf" : ""}${s.monthly != null ? ` · ${euro(s.monthly.toFixed(2))}` : ""}</option>`).join("")}</select>` : `<input data-k="size" value="${esc(row.size)}" autocapitalize="characters" spellcheck="false">`}</label>
          <button type="button" class="btn small" data-rm="${i}" ${rows.length <= 1 ? "disabled" : ""} aria-label="Server ${i + 1} weghalen">Weg</button></div>`;
      }).join("")}</div>
      <div class="row"><button type="button" class="btn small" data-add="data">Server met gegevens erbij</button><button type="button" class="btn small" data-add="witness">Witness erbij</button></div>
      <div class="row"><label>Werkkopie<select data-store="replica">${o.storage.map((g) => `<option value="${esc(g.id)}" ${g.id === store.replica ? "selected" : ""}>${FLAG(g.country)} ${esc(g.label)}</option>`).join("")}</select></label>
        <label>Back-up<select data-store="backup">${o.storage.map((g) => `<option value="${esc(g.id)}" ${g.id === store.backup ? "selected" : ""}>${FLAG(g.country)} ${esc(g.label)}</option>`).join("")}</select></label></div>
      <label class="check"><input type="checkbox" data-zuinig ${store.zuinig ? "checked" : ""}> Back-ups in goedkopere opslag</label>
      <p class="hint">Die opslag staat op één plek binnen de regio in plaats van op meerdere. De werkkopie blijft in gewone opslag. Dit geldt voor nieuwe klanten.</p>
      <p class="hint">${total === null ? "Van een deel is de prijs onbekend." : `Servers samen ongeveer ${euro(total.toFixed(2))} per maand (excl. btw), plus opslag.`}</p>
      <div class="row"><button type="button" class="btn primary" data-save>Servers en opslag bewaren</button></div><p class="msg" data-msg></p>`;
    $$(".prow", box).forEach((el) => {
      const row = rows[Number(el.dataset.i)];
      $$("[data-k]", el).forEach((inp) => inp.onchange = () => {
        if (inp.dataset.k === "where") { const i = inp.value.indexOf(":"); row.provider = inp.value.slice(0, i); row.region = inp.value.slice(i + 1); }
        else row[inp.dataset.k] = inp.value;
        if (inp.dataset.k !== "size") {
          // Andere regio of soort: het goedkoopste passende formaat daar, als het huidige er niet is of niet past.
          const sizes = sizesOf(row);
          const cur = sizes?.find((s) => s.size === row.size);
          if (sizes && (!cur || !fits(cur, row.kind))) row.size = sizes.filter((s) => !s.traag && fits(s, row.kind)).sort((a, z) => (a.monthly ?? 999) - (z.monthly ?? 999))[0]?.size ?? row.size;
        }
        draw();
      });
    });
    $$("[data-rm]", box).forEach((x) => x.onclick = () => { rows.splice(Number(x.dataset.rm), 1); draw(); });
    $$("[data-add]", box).forEach((x) => x.onclick = () => {
      const kind = x.dataset.add, provider = rows.at(-1)?.provider ?? "scaleway", region = rows.at(-1)?.region ?? provOf(provider).regions[0].id;
      const s = (sizesOf({ provider, region }) ?? []).filter((y) => !y.traag && fits(y, kind)).sort((a, z) => (a.monthly ?? 999) - (z.monthly ?? 999))[0];
      rows.push({ kind, provider, region, size: s?.size ?? rows.at(-1)?.size ?? "" });
      draw();
    });
    $$("[data-store]", box).forEach((x) => x.onchange = () => { store[x.dataset.store] = x.value; });
    $("[data-zuinig]", box).onchange = (e) => { store.zuinig = e.target.checked; };
    $("[data-save]", box).onclick = (e) => busy(e.target, async () => {
      try {
        await api(`/v1/admin/bundles/${encodeURIComponent(b.id)}`, { method: "PUT", body: { placement: rows, storage: [{ region: store.replica, purpose: "replica" }, { region: store.backup, purpose: "backup", ...(store.zuinig ? { zuinig: true } : {}) }] } });
        toast("Servers en opslag bewaard"); rerender();
      } catch (err) { setMsg($("[data-msg]", box), err.message); }
    });
  };
  draw();
}
