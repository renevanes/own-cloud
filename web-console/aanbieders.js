/** Aanbieders laten zien en kiezen: hun huisstijl, de keuzelijst en een uitnodigingscode. */
import { $, api, esc, eurStr } from "./basis.js";

/** Huisstijl van de gekozen aanbieder toepassen (accentkleur), of terug naar de standaard. */
export function applyBrand(brand) {
  const ok = brand?.accentColor && /^#[0-9a-f]{6}$/i.test(brand.accentColor);
  if (ok) document.documentElement.style.setProperty("--accent", brand.accentColor);
  else document.documentElement.style.removeProperty("--accent");
}
export const brandLine = (b) => b?.name ? `<div class="byline">${b.logo ? `<img src="${esc(b.logo)}" alt="" class="blogo">` : ""}<span>Aangeboden door <b>${esc(b.name)}</b>${b.contact?.email ? ` · <a href="mailto:${esc(b.contact.email)}">${esc(b.contact.email)}</a>` : ""}${b.contact?.phone ? ` · ${esc(b.contact.phone)}` : ""}</span></div>` : "";

/** Eén aanbieder in een keuzelijst; een aanbieder die nog niet antwoordt, is te zien maar niet te kiezen. */
export function aanbiederChoice(a, i, p) {
  const off = a.bereikbaar === false;
  return `<button class="choice aanbieder" data-i="${i}"${off ? " disabled aria-disabled=\"true\"" : ""}><span class="alogo" id="${p}logo${i}"></span><span><b>${esc(a.naam)}</b><span class="muted">${esc([a.land, a.omschrijving].filter(Boolean).join(" · "))}</span><span class="muted aprice" id="${p}price${i}">${off ? "Nog niet beschikbaar" : ""}</span></span></button>`;
}
/** Logo en "vanaf"-prijs ophalen voor de aanbieders die antwoorden. */
export function aanbiederBrands(list, p) {
  list.forEach(async (a, i) => {
    if (a.bereikbaar === false) return;
    try {
      const b = await api(`/api/aanbieder/brand?url=${encodeURIComponent(a.url)}`);
      if (b.logo && $(`#${p}logo${i}`)) $(`#${p}logo${i}`).innerHTML = `<img src="${esc(b.logo)}" alt="">`;
      const from = (b.bundles ?? []).map((x) => Number(x.monthly?.value)).filter((n) => n > 0).sort((x, y) => x - y)[0];
      if (from && $(`#${p}price${i}`)) $(`#${p}price${i}`).textContent = `vanaf ${eurStr({ currency: "EUR", value: from.toFixed(2) })} per maand`;
    } catch { if ($(`#${p}price${i}`)) $(`#${p}price${i}`).textContent = "nu niet bereikbaar"; }
  });
}

/** Bij welke aanbieder hoort deze uitnodigingscode? */
export async function zoekCode(tekst) {
  const code = tekst.trim(), { aanbieders } = await api("/api/aanbieders");
  for (const a of aanbieders.filter((x) => x.bereikbaar !== false)) {
    const r = await api(`/api/aanbieder/invite?url=${encodeURIComponent(a.url)}&code=${encodeURIComponent(code)}`).catch(() => null);
    if (r?.valid) return { url: a.url, invite: code };
  }
  throw new Error("Deze code kennen we bij geen enkele aanbieder. Gebruik de link uit je uitnodiging.");
}
