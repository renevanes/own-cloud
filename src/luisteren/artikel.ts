/**
 * De tekst van een nieuwspagina, zonder menu's en reclame. Alleen wat de site zonder inloggen aan iedereen laat zien: eerst de tekst die de
 * site zelf voor zoekmachines aanwijst (articleBody), anders het artikel op de pagina.
 */
import { kenmerk, webadres } from "./feed.js";
import { blokken, kap, regel, tekens, type Blok } from "./tekst.js";

const lengte = (b: Blok[]) => b.reduce((n, x) => n + x.t.length, 0);
function uitGegevens(html: string): Blok[] {
  let beste = "";
  for (const m of html.matchAll(/<script\b[^<>]*application\/ld\+json[^<>]*>([\s\S]{1,2000000}?)<\/script>/gi)) {
    let ruw: unknown; try { ruw = JSON.parse(m[1]); } catch { continue; }
    const rij = [ruw]; let n = 0;
    for (let x; (x = rij.pop()) !== undefined && n++ < 2000;) {
      if (Array.isArray(x)) rij.push(...x.slice(0, 200)); else if (x && typeof x === "object") { const t = (x as { articleBody?: unknown }).articleBody; if (typeof t === "string" && t.length > beste.length) beste = t; for (const v of Object.values(x)) if (v && typeof v === "object") rij.push(v); }
    }
  }
  if (!beste) return [];
  if (/<p[\s>]/i.test(beste)) return blokken(beste);
  return tekens(beste).split(/\n+/).map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 400).map((t) => ({ s: "p", t }));
}
function uitPagina(html: string): Blok[] {
  const delen = [...html.matchAll(/<article\b/gi)].slice(0, 30).map((m) => { const e = html.indexOf("</article", m.index); return html.slice(m.index, e < 0 ? undefined : e); });
  const tekst = (d: string) => blokken(d.replace(/<header\b[\s\S]{0,20000}?<\/header>/gi, ""));
  let beste = delen.map(tekst).reduce((a, b) => (lengte(b) > lengte(a) ? b : a), [] as Blok[]);
  // Zonder artikel, of met alleen korte kaartjes naar andere pagina's: het hoofddeel. Heeft de pagina dat ook niet, dan alles.
  const main = /<main\b/i.exec(html);
  if (main && lengte(beste) < 600) { const e = html.indexOf("</main", main.index), m = tekst(html.slice(main.index, e < 0 ? undefined : e)); if (!delen.length || lengte(m) > 3 * lengte(beste)) beste = m; }
  else if (!delen.length) { const b = html.search(/<body\b/i); if (b >= 0) beste = tekst(html.slice(b)); }
  // Losse woorden zoals "Delen" en "Lees ook" horen niet bij het verhaal.
  return beste.filter((b) => b.s === "h" ? b.t.length > 3 && !/^(lees ook|meer over|gerelateerd|deel dit|reacties|related|share)/i.test(b.t) : b.t.length > 40 || /[.!?…"”']$/.test(b.t) && b.t.length > 15);
}
export function artikelUit(html: string): Blok[] { const a = uitGegevens(html), b = uitPagina(html); return lengte(a) >= Math.min(400, lengte(b)) ? a : b; }

/** Titel, korte tekst en plaatje die een pagina over zichzelf geeft. */
export function kopVan(html: string, adres: string) {
  const kop = html.slice(0, 400_000), meta = new Map<string, string>();
  for (const m of kop.matchAll(/<meta\b([^<>]{1,3000})>/gi)) { const naam = (kenmerk(m[1], "property") || kenmerk(m[1], "name")).toLowerCase(); if (naam && !meta.has(naam)) meta.set(naam, kenmerk(m[1], "content")); }
  return { maker: /^https?:/i.test(meta.get("author") ?? "") ? "" : regel(meta.get("author") ?? "", 120), titel: regel(meta.get("og:title") || /<title[^<>]*>([^<]{1,500})/i.exec(kop)?.[1] || ""), tekst: kap(regel(meta.get("og:description") || meta.get("description") || "", 1000), 1000), beeld: webadres(meta.get("og:image") || meta.get("twitter:image") || "", adres), datum: Date.parse(meta.get("article:published_time") ?? "") || 0 };
}
/** Een lijst met pagina's (sitemap) van een site zonder feed. */
export const uitSitemap = (xml: string) => [...xml.matchAll(/<url>([\s\S]{1,5000}?)<\/url>/gi)].slice(0, 20_000).map((m) => ({ link: webadres(tekens(/<loc>\s*([^<]{1,2000}?)\s*<\/loc>/i.exec(m[1])?.[1] ?? "")), datum: Date.parse(/<lastmod>\s*([^<]{4,40}?)\s*<\/lastmod>/i.exec(m[1])?.[1] ?? "") || 0 })).filter((x) => x.link);
