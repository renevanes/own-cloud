import { Zip } from "/shared/zip.js";

/**
 * Een epub openen in de browser. Een boek komt van buiten: alleen de tekst, de opbouw en de plaatjes komen eruit. Opmaakregels,
 * scripts en adressen van plaatjes op internet niet, dus een boek kan niets uitvoeren en niet doorgeven dat je het leest.
 */
const MAG = new Set("p,h1,h2,h3,h4,h5,h6,div,span,em,i,b,strong,u,s,sub,sup,small,blockquote,ul,ol,li,dl,dt,dd,table,thead,tbody,tr,td,th,caption,br,hr,pre,code,figure,figcaption,section,article,aside,header,footer,cite,q,ruby,rt,rp,kbd".split(","));
const WEG = new Set("script,style,iframe,object,embed,form,input,button,select,textarea,audio,video,source,link,meta,title,head,template,noscript,math".split(","));
const BLOK = "p,h1,h2,h3,h4,h5,h6,li,dt,dd,td,th,blockquote,pre,figcaption,caption,div,section";
const zoekPad = (basis, href) => { try { return decodeURIComponent(new URL(href, `http://x/${basis.split("/").map(encodeURIComponent).join("/")}`).pathname.slice(1)); } catch { return ""; } };
const deelVan = (href) => { try { return decodeURIComponent(href.split("#")[1] ?? ""); } catch { return ""; } };
const naam = (el) => el.localName.toLowerCase();
const alle = (el, n) => [...el.getElementsByTagNameNS("*", n)];

export async function leesEpub(buffer) {
  const zip = Zip.lees(buffer), doos = await zip.xml("META-INF/container.xml"), opfPad = doos && alle(doos, "rootfile")[0]?.getAttribute("full-path");
  if (!opfPad || !zip.heeft(opfPad)) throw new Error("Dit is geen boek dat hier open kan. Alleen epub werkt.");
  const slot = zip.heeft("META-INF/encryption.xml") ? alle(await zip.xml("META-INF/encryption.xml"), "CipherReference").map((c) => zoekPad("", c.getAttribute("URI") ?? "")) : [];
  if (slot.some((p) => /\.x?html?$/i.test(p))) throw new Error("Op dit boek zit een kopieerslot van de winkel. Het kan daarom alleen open in de app van de winkel.");
  const opf = await zip.xml(opfPad), meta = (n) => alle(opf, n)[0]?.textContent.trim() ?? "", delen = new Map();
  for (const i of alle(opf, "item")) delen.set(i.getAttribute("id"), { pad: zoekPad(opfPad, i.getAttribute("href") ?? ""), soort: i.getAttribute("media-type") ?? "", eigen: i.getAttribute("properties") ?? "" });
  const hoofdstukken = alle(opf, "itemref").filter((r) => r.getAttribute("linear") !== "no").map((r) => delen.get(r.getAttribute("idref"))).filter((d) => d && zip.heeft(d.pad)).map((d) => ({ pad: d.pad, gewicht: Math.max(1, zip.delen.get(d.pad).grootte) }));
  if (!hoofdstukken.length) throw new Error("Dit boek heeft geen tekst.");
  const totaal = hoofdstukken.reduce((n, h) => n + h.gewicht, 0), soorten = new Map([...delen.values()].map((d) => [d.pad, d.soort])), bladen = new Map();

  async function document(pad) {
    // Letters zoals &nbsp; kent een los xml-bestand niet; dan leest de gewone html-lezer het.
    const t = await zip.tekst(pad); if (t === null) return null;
    const x = new DOMParser().parseFromString(t, "application/xhtml+xml"); return x.getElementsByTagName("parsererror").length ? new DOMParser().parseFromString(t, "text/html") : x;
  }
  // ───────── Inhoudsopgave ─────────
  const nr = (pad) => hoofdstukken.findIndex((h) => h.pad === pad), inhoud = [];
  const erin = (titel, href, basis, diep) => { const i = nr(zoekPad(basis, href)); titel = titel?.replace(/\s+/g, " ").trim(); if (i >= 0 && titel && inhoud.length < 2000) inhoud.push({ titel: titel.slice(0, 200), hoofdstuk: i, anker: deelVan(href), diep }); };
  const nav = [...delen.values()].find((d) => d.eigen.split(/\s+/).includes("nav")), ncx = [...delen.values()].find((d) => d.soort === "application/x-dtbncx+xml");
  try {
    if (nav) { const doc = await document(nav.pad), lijst = alle(doc, "nav").find((n) => /toc/.test(n.getAttribute("epub:type") ?? n.getAttributeNS("http://www.idpf.org/2007/ops", "type") ?? "")) ?? alle(doc, "nav")[0]; for (const a of lijst ? alle(lijst, "a") : []) { let diep = -1; for (let p = a; p && p !== lijst; p = p.parentNode) if (naam(p) === "ol") diep++; erin(a.textContent, a.getAttribute("href") ?? "", nav.pad, Math.max(0, diep)); } }
    if (!inhoud.length && ncx) for (const p of alle(await zip.xml(ncx.pad), "navPoint")) { let diep = 0; for (let q = p.parentNode; q && naam(q) === "navpoint"; q = q.parentNode) diep++; erin(alle(p, "text")[0]?.textContent, alle(p, "content")[0]?.getAttribute("src") ?? "", ncx.pad, Math.min(diep, 4)); }
  } catch { /* zonder inhoudsopgave is het boek nog goed te lezen */ }

  // ───────── Een hoofdstuk, veilig nagebouwd ─────────
  function veilig(bron, pad) {
    const uit = window.document.createElement("div");
    const loop = (van, naar, diep) => {
      for (const n of van.childNodes) {
        if (n.nodeType === 3 || n.nodeType === 4) { naar.append(n.data); continue; }
        if (n.nodeType !== 1 || diep > 200) continue;
        const wat = naam(n); if (WEG.has(wat)) continue;
        const beeld = wat === "img" ? n.getAttribute("src") : wat === "image" ? n.getAttribute("href") ?? n.getAttributeNS("http://www.w3.org/1999/xlink", "href") : null;
        let el = naar;
        if (beeld) { el = window.document.createElement("img"); el.dataset.beeld = zoekPad(pad, beeld); el.alt = n.getAttribute("alt") ?? ""; naar.append(el); continue; }
        if (wat === "a") {
          const href = n.getAttribute("href") ?? ""; el = window.document.createElement("a");
          if (/^https?:\/\//i.test(href)) { el.href = href; el.target = "_blank"; el.rel = "noreferrer noopener"; } else if (href && !/^[a-z]+:/i.test(href) && nr(zoekPad(pad, href)) >= 0) { el.href = "#"; el.dataset.hoofdstuk = nr(zoekPad(pad, href)); el.dataset.anker = deelVan(href); }
        } else if (MAG.has(wat)) { el = window.document.createElement(wat); for (const a of ["colspan", "rowspan"]) if (/^\d{1,2}$/.test(n.getAttribute(a) ?? "")) el.setAttribute(a, n.getAttribute(a)); }
        const id = n.getAttribute("id"); if (id) { if (el === naar) { el = window.document.createElement("span"); } el.dataset.id = id; }
        if (el !== naar) naar.append(el);
        loop(n, el, diep + 1);
      }
    };
    loop(bron, uit, 0); return uit;
  }
  async function hoofdstuk(i) {
    const { pad } = hoofdstukken[i], doc = await document(pad), lijf = doc && (alle(doc, "body")[0] ?? doc.documentElement);
    return lijf ? veilig(lijf, pad) : window.document.createElement("div");
  }
  const teksten = new Map();
  async function tekst(i) { if (!teksten.has(i)) teksten.set(i, (await hoofdstuk(i)).textContent); return teksten.get(i); }
  async function plaatje(pad) {
    if (bladen.has(pad)) return bladen.get(pad);
    const soort = soorten.get(pad) ?? "", b = /^image\/(?:jpeg|png|gif|webp|svg\+xml|avif|bmp)$/.test(soort) ? await zip.bytes(pad) : null, url = b ? URL.createObjectURL(new Blob([b], { type: soort })) : "";
    bladen.set(pad, url); return url;
  }
  async function kaft() {
    const id = alle(opf, "meta").find((m) => m.getAttribute("name") === "cover")?.getAttribute("content"), eigen = [...delen.values()].find((d) => d.eigen.split(/\s+/).includes("cover-image")) ?? delen.get(id) ?? [...delen.values()].find((d) => /^image\//.test(d.soort) && /cover|kaft|omslag/i.test(d.pad));
    let pad = eigen && /^image\//.test(eigen.soort) ? eigen.pad : ""; if (!pad) pad = (await hoofdstuk(0)).querySelector("img")?.dataset.beeld ?? "";
    return pad ? plaatje(pad) : "";
  }
  return {
    titel: meta("title"), maker: alle(opf, "creator").map((c) => c.textContent.trim()).filter(Boolean).slice(0, 3).join(", "), taal: /^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(meta("language")) ? meta("language") : "nl",
    aantal: hoofdstukken.length, inhoud, hoofdstuk, tekst, plaatje, kaft,
    /** Hoe ver in het hele boek (0 tot 1). */
    deel: (i, binnen) => (hoofdstukken.slice(0, i).reduce((n, h) => n + h.gewicht, 0) + hoofdstukken[i].gewicht * binnen) / totaal,
    /** Het hoofdstuk op dit deel van het boek, en hoe ver daarin. */
    bij(deel) { let n = deel * totaal; for (let i = 0; i < hoofdstukken.length; i++) { if (n < hoofdstukken[i].gewicht || i === hoofdstukken.length - 1) return { hoofdstuk: i, binnen: Math.min(1, n / hoofdstukken[i].gewicht) }; n -= hoofdstukken[i].gewicht; } },
    sluit() { for (const u of bladen.values()) if (u) URL.revokeObjectURL(u); bladen.clear(); },
  };
}

/** De kaft klein als jpeg (base64), om bij het boek te bewaren. */
export async function kleineKaft(url) {
  try {
    const i = new Image(); i.src = url; await i.decode(); const h = 420, b = Math.min(420, Math.round((i.naturalWidth || 280) / (i.naturalHeight || 420) * h)), c = Object.assign(document.createElement("canvas"), { width: b, height: h }), g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, b, h); g.drawImage(i, 0, 0, b, h);
    for (const q of [0.8, 0.6, 0.4]) { const d = c.toDataURL("image/jpeg", q).split(",")[1]; if (d.length * 0.75 < 78_000) return d; }
  } catch { /* geen kaft */ }
  return "";
}
/** De zinnen van een hoofdstuk vanaf `teken`, met hun plek. Een kop en de alinea eronder blijven twee zinnen. */
export function zinnen(el, taal, teken = 0) {
  const groepen = [], loop = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let at = 0, laatst;
  for (let n; (n = loop.nextNode());) { const blok = n.parentElement.closest(BLOK) ?? el; if (blok !== laatst) { groepen.push({ van: at, t: "" }); laatst = blok; } groepen.at(-1).t += n.data; at += n.length; }
  const knip = window.Intl?.Segmenter && new Intl.Segmenter(taal, { granularity: "sentence" }), uit = [];
  for (const g of groepen) for (const z of knip ? knip.segment(g.t) : [{ segment: g.t, index: 0 }]) for (let i = 0; i < z.segment.length;) {
    let eind = Math.min(z.segment.length, i + 800); if (eind < z.segment.length) { const s = z.segment.lastIndexOf(" ", eind); if (s > i) eind = s + 1; }
    const t = z.segment.slice(i, eind), van = g.van + z.index + i; if (/[\p{L}\p{N}]/u.test(t) && van + t.length > teken) uit.push({ t: t.replace(/\s+/g, " ").trim(), van, tot: van + t.trimEnd().length }); i = eind;
  }
  return uit;
}
