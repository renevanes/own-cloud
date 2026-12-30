import { CODE, CURSIEF, DOOR, goedAdres, schrijfRegel, VET } from "/shared/wikitekst.js";

/**
 * Wat je plakt wordt gewone regels van een pagina. Uit een website, Word of Google Docs komen kopjes, lijsten, tabellen en links mee; kleuren, letters en
 * plaatjes van een ander niet: een plaatje van een andere website zou verklappen dat jij hier zit te lezen.
 */
const NIET = /^(SCRIPT|STYLE|TEMPLATE|HEAD|TITLE|META|LINK|NOSCRIPT|IFRAME|OBJECT|SVG|IMG|VIDEO|AUDIO|CANVAS|SELECT|TEXTAREA|BUTTON)$/, BLOK = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|NAV|FIGURE|FIGCAPTION|DL|DT|DD|ADDRESS|FORM|FIELDSET|DETAILS|SUMMARY|BODY|CENTER)$/;
const TEKST = { soort: "tekst", vak: "", diep: 0 };

/** Welke opmaak een element aan zijn tekst geeft. */
export function merkVanElement(n, m) {
  const t = n.tagName, st = n.style ?? {}, w = st.fontWeight, dik = w === "bold" || Number(w) >= 600, dun = w === "normal" || (Number(w) > 0 && Number(w) < 600);
  if ((/^(B|STRONG)$/.test(t) && !dun) || dik) m |= VET; else if (dun && t !== "B") m &= ~VET;
  if (/^(I|EM|CITE)$/.test(t) && st.fontStyle !== "normal" || st.fontStyle === "italic") m |= CURSIEF; if (/^(S|STRIKE|DEL)$/.test(t) || /line-through/.test(st.textDecoration ?? "")) m |= DOOR; if (/^(CODE|KBD|SAMP|TT)$/.test(t)) m |= CODE; return m;
}
/** Tekst waar websites in staan: die worden een link. */
function metLinks(t, m, l) {
  if (l || m & CODE) return [{ t, m, l }]; const uit = []; let van = 0;
  for (const x of t.matchAll(/https?:\/\/[^\s()<>"]+[^\s()<>".,;:!?']/gi)) { if (x.index > van) uit.push({ t: t.slice(van, x.index), m, l }); uit.push({ t: x[0], m, l: x[0] }); van = x.index + x[0].length; }
  if (van < t.length) uit.push({ t: t.slice(van), m, l }); return uit;
}

/** `kent(nummer)` = is dit een bijlage van deze pagina? Een foto uit een andere pagina kan niet mee. */
export function uitHtml(html, kent = () => false) {
  const doc = new DOMParser().parseFromString(html, "text/html"), eigen = doc.querySelector("[data-eigen-wiki]");
  if (eigen) try { const r = JSON.parse(eigen.dataset.eigenWiki); if (Array.isArray(r) && r.every((x) => typeof x === "string" && !/[\n\r]/.test(x))) return r.filter((x) => { const b = /^!\[.*\]\(bijlage:(\d+)/.exec(x); return !b || kent(Number(b[1])); }); } catch { /* dan als gewone opmaak */ }
  const uit = []; let s = [], b = TEKST;
  const klaar = (dan) => { while (s.length && !s.at(-1).t.trim()) s.pop(); if (s.length) { s[s.length - 1] = { ...s.at(-1), t: s.at(-1).t.trimEnd() }; uit.push(schrijfRegel(b, s)); s = []; b = dan ?? { ...TEKST, vak: b.vak }; } else if (dan) b = dan; };
  const letters = (t, m, l) => { t = t.replace(/[\s\u00a0]+/g, " "); if (!s.length || / $/.test(s.at(-1).t)) t = t.trimStart(); if (t) s.push(...metLinks(t, m, l)); };
  const kaal = (n) => [...n.childNodes].map((k) => (k.nodeType === 3 ? k.data : k.nodeType !== 1 || NIET.test(k.tagName) ? "" : k.tagName === "BR" ? "\n" : /^(DIV|P|LI)$/.test(k.tagName) ? `${kaal(k)}\n` : kaal(k))).join("");
  function tabel(n, ctx) {
    const rijen = [...n.querySelectorAll("tr")].filter((r) => r.closest("table") === n).map((r) => [...r.children].filter((c) => /^T[DH]$/.test(c.tagName))).filter((r) => r.length);
    // Een tabel van één kolom is meestal alleen indeling, zoals in een nieuwsbrief.
    if (!rijen.length || rijen.every((r) => r.length < 2)) { for (const r of rijen) for (const c of r) { klaar(); loop(c, ctx); klaar(); } return; }
    klaar(); const breed = Math.min(20, Math.max(...rijen.map((r) => r.length)));
    rijen.forEach((r, i) => { const vakken = Array.from({ length: breed }, (_, k) => { if (!r[k]) return []; const oud = [s, b, uit.length]; s = []; b = TEKST; loop(r[k], { ...ctx, m: 0, cel: true }); const erin = s; [s, b] = oud; return erin; }); uit.push(schrijfRegel({ soort: "rij", kop: !i && r.every((c) => c.tagName === "TH" || c.closest("thead")) }, vakken)); });
  }
  function loop(n, ctx) {
    for (const k of n.childNodes) {
      if (k.nodeType === 3) { letters(k.data, ctx.m, ctx.l); continue; } if (k.nodeType !== 1 || NIET.test(k.tagName) || k.style?.display === "none") continue;
      const t = k.tagName, m = merkVanElement(k, ctx.m), h = /^H([1-6])$/.exec(t), blok = ctx.cel ? () => letters(" ", 0, "") : klaar;
      if (t === "BR") blok();
      else if (ctx.cel) { if (BLOK.test(t) || /^(LI|UL|OL|TR|H\d)$/.test(t)) blok(); loop(k, { ...ctx, m, l: t === "A" && goedAdres(k.getAttribute("href") ?? "") ? k.getAttribute("href") : ctx.l }); }
      else if (h) { klaar({ soort: `kop${Math.min(3, Number(h[1]))}`, vak: ctx.vak, diep: 0 }); loop(k, { ...ctx, m: 0 }); klaar({ ...TEKST, vak: ctx.vak }); b = { ...TEKST, vak: ctx.vak }; }
      else if (t === "UL" || t === "OL") { klaar(); loop(k, { ...ctx, m, lijst: [...ctx.lijst, t === "OL" ? "nummer" : "punt"] }); klaar(); b = { ...TEKST, vak: ctx.vak }; }
      else if (t === "LI") {
        const vink = k.querySelector(":scope > input[type=checkbox], :scope > label > input[type=checkbox], :scope > p > input[type=checkbox]"), diep = Math.max(0, ctx.lijst.length - 1);
        klaar({ soort: vink ? "vink" : ctx.lijst.at(-1) ?? "punt", aan: !!vink && (vink.checked || vink.hasAttribute("checked")), vak: ctx.vak, diep: Math.min(5, diep) }); loop(k, { ...ctx, m }); klaar(); b = { ...TEKST, vak: ctx.vak };
      } else if (t === "BLOCKQUOTE") { klaar({ ...TEKST, vak: "citaat" }); loop(k, { ...ctx, m, vak: "citaat" }); klaar(); b = { ...TEKST, vak: ctx.vak }; }
      else if (t === "PRE") { klaar(); for (const r of kaal(k).replace(/\n$/, "").split(/\r?\n/)) uit.push(`\t${r.replace(/\t/g, "    ")}`); }
      else if (t === "TABLE") tabel(k, { ...ctx, m }); else if (t === "HR") { klaar(); uit.push("---"); }
      else if (BLOK.test(t)) { klaar(); loop(k, { ...ctx, m }); klaar(); }
      else { const a = t === "A" ? k.getAttribute("href") ?? "" : ""; loop(k, { ...ctx, m, l: a && goedAdres(a) && !a.startsWith("bijlage:") && a[0] !== "#" ? a : ctx.l }); }
    }
  }
  loop(doc.body, { m: 0, l: "", vak: "", lijst: [] }); klaar(); return uit;
}

/** Gewone tekst: een regel wordt een regel, en streepjes, cijfers en vakjes aan het begin worden een lijst. */
export function uitPlat(tekst) {
  return tekst.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").map((r) => {
    const m = /^([ \t]*)(?:([-*•]) (?:\[([ xX])\] )?|(\d+)[.)] |([☐☑☒]) ?)(.*)$/.exec(r), t = (m ? m[6] : r).replace(/\t/g, "  ");
    const b = m ? { soort: m[3] || m[5] ? "vink" : m[4] ? "nummer" : "punt", vak: "", diep: Math.min(5, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), aan: /[xX]/.test(m[3] ?? "") || /[☑☒]/.test(m[5] ?? "") } : TEKST; return schrijfRegel(b, metLinks(t, 0, ""));
  });
}
