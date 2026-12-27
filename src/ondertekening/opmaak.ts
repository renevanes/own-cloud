// taal: niet vertalen (alleen opmaak; de woorden komen uit kern.ts)
/**
 * De ondertekening als blok in een mail, en waar hij komt. Mailprogramma's kennen weinig opmaak: daarom een tabel met de stijl erin, en
 * het logo als los plaatje bij het bericht (`cid:`), want een plaatje van internet houden ze tegen.
 */
export interface Bedrijfsblok { naam: string; adres: string; telefoon: string; site: string; regel: string; voet: string; logo: "links" | "boven" | "geen" }
export interface Eigen { naam: string; functie: string; telefoon: string; groet: string }
export interface Beeld { src: string; breed: number; hoog: number }

const TEKENS: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => TEKENS[c]);
const LETTER = "font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif";
/** Alleen een gewoon webadres wordt een link. */
export function webadres(s: string): string | null {
  try { const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.href : null; } catch { return null; }
}
const regels = (b: Bedrijfsblok, e: Eigen) => ({ wie: [e.functie, ...(e.naam && b.naam !== e.naam ? [b.naam] : [])], waar: [b.adres, [e.telefoon, b.telefoon].filter(Boolean).join(" · ")], slot: b.regel });

export function alsTekst(b: Bedrijfsblok, e: Eigen): string {
  const r = regels(b, e), vol = (l: string[]) => l.filter(Boolean).join("\n");
  return ["-- ", [e.groet, vol([e.naam || b.naam, ...r.wie]), vol([...r.waar, b.site, r.slot]), b.voet].filter(Boolean).join("\n\n")].join("\n");
}
export function alsHtml(b: Bedrijfsblok, e: Eigen, kleur: string, beeld: Beeld | null): string {
  const r = regels(b, e), rij = (s: string, stijl = "") => (s ? `<div${stijl ? ` style="${stijl}"` : ""}>${s}</div>` : ""), url = b.site && webadres(b.site);
  const site = b.site && (url ? `<a href="${esc(url)}" style="color:${kleur};text-decoration:none">${esc(b.site.replace(/^https?:\/\//i, "").replace(/\/$/, ""))}</a>` : esc(b.site));
  const plaatje = beeld && `<img src="${esc(beeld.src)}" width="${beeld.breed}" height="${beeld.hoog}" alt="${esc(b.naam)}" style="display:block;border:0">`;
  const tekst = `${rij(esc(e.naam || b.naam), `font-weight:600;font-size:15px;color:${kleur}`)}${r.wie.map((s) => rij(esc(s))).join("")}${rij(esc(r.waar[0]), "margin-top:6px")}${rij(esc(r.waar[1]))}${rij(site)}${rij(esc(r.slot), "margin-top:6px")}`;
  const cel = (inhoud: string, stijl: string) => `<td style="vertical-align:top;${stijl}">${inhoud}</td>`;
  const blok = plaatje && b.logo === "links" ? `<tr>${cel(plaatje, "padding:2px 14px 0 0")}${cel(tekst, `padding:0 0 0 14px;border-left:3px solid ${kleur}`)}</tr>` : `${plaatje ? `<tr>${cel(plaatje, "padding:0 0 10px 0")}</tr>` : ""}<tr>${cel(tekst, "padding:0")}</tr>`;
  return `<div style="${LETTER};font-size:14px;line-height:1.45;color:#24302c">${rij(esc(e.groet), "margin:0 0 12px 0")}<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${LETTER};font-size:14px;line-height:1.45;color:#24302c">${blok}</table>${rij(esc(b.voet).replace(/\n/g, "<br>"), "margin-top:12px;font-size:12px;color:#66736e")}</div>`;
}

/** Gewone tekst als opmaak, met elke regel op zijn eigen regel. */
export const tekstAlsHtml = (t: string) => esc(t).replace(/ {2}/g, "&nbsp; ").replace(/\r?\n/g, "<br>");
const inLetter = (html: string) => `<div style="${LETTER};font-size:15px;line-height:1.5">${html}</div>`;

/** Bij welke regel het bericht begint waar je op antwoordt of dat je doorstuurt. Schreef je eronder of ertussen, dan hoort de ondertekening aan het eind. */
export function citaatVanaf(r: string[]): number {
  for (let i = 0; i < r.length; i++) {
    const t = r[i].trim();
    if (t.length < 200 && t.length > 12 && t.startsWith("-----") && t.endsWith("-----") && /[^-\s]/.test(t)) return i;
    if (!t.startsWith(">")) continue;
    if (r.slice(i).some((x) => x.trim() && !x.trim().startsWith(">"))) return r.length;
    let k = i - 1; while (k >= 0 && !r[k].trim()) k--;
    return k >= 0 && r[k].trim().endsWith(":") ? k : i; // met "Op … schreef …:" erbij
  }
  return r.length;
}
export function inTekst(tekst: string, blok: string): string {
  const r = tekst.replace(/\r\n/g, "\n").split("\n"), i = citaatVanaf(r), voor = r.slice(0, i).join("\n").trimEnd(), na = r.slice(i).join("\n");
  return `${voor}${voor ? "\n\n" : ""}${blok}${na ? `\n\n${na}` : ""}`;
}
const REGELEINDE = /<br\s{0,9}\/?>|<\/?(?:div|p|ul|ol|li|blockquote)\b[^<>]*>/gi, LEEG = ["<br>", "<br/>", "<br />", "&nbsp;", "<div></div>"];
/** Alleen om te zien waar het citaat begint; dit komt nergens in een bericht. */
const kaal = (s: string) => s.split("<").map((deel, i) => (i ? deel.slice(deel.indexOf(">") + 1) : deel)).join("").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
export function inHtml(html: string, blok: string): string {
  const stukken: { van: number; tekst: string }[] = []; let van = 0;
  for (const m of html.matchAll(REGELEINDE)) { stukken.push({ van, tekst: kaal(html.slice(van, m.index)) }); van = m.index + m[0].length; }
  stukken.push({ van, tekst: kaal(html.slice(van)) });
  const i = citaatVanaf(stukken.map((s) => s.tekst)), knip = i < stukken.length ? stukken[i].van : html.length, na = html.slice(knip);
  let voor = html.slice(0, knip).trimEnd();
  for (let staart; (staart = LEEG.find((l) => voor.endsWith(l))); ) voor = voor.slice(0, -staart.length).trimEnd();
  return `${voor}${voor ? "<br><br>" : ""}${blok}${na ? `<br><br>${na}` : ""}`;
}
/** Het hele bericht met de ondertekening erin, als tekst en als opmaak. */
export const metBlok = (m: { text: string; html?: string }, tekst: string, html: string) => ({ text: inTekst(m.text, tekst), html: inLetter(inHtml(m.html ?? tekstAlsHtml(m.text), html)) });
