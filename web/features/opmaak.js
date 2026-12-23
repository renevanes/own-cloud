/**
 * Opmaak in een nieuw bericht: vet, cursief, een lijst en links. Zonder opmaak blijft het bericht gewone tekst.
 *
 * Plakken geeft gewone tekst. Een bewaard concept of vast antwoord gaat door `clean`: die bouwt het opnieuw op met alleen
 * de tekens hieronder, dus scripts, plaatjes en andermans stijl komen er niet in.
 */
import { icoon } from "/shared/iconen.js";
const KEEP = { B: "b", STRONG: "b", I: "i", EM: "i", U: "u", A: "a", UL: "ul", OL: "ol", LI: "li", BR: "br", P: "div", DIV: "div", BLOCKQUOTE: "blockquote", H1: "div", H2: "div", H3: "div", H4: "div", TR: "div" };
const SKIP = new Set(["SCRIPT", "STYLE", "TITLE", "HEAD", "TEMPLATE", "NOSCRIPT", "SVG", "MATH", "IFRAME", "OBJECT"]);
export const safeUrl = (s) => { const t = String(s ?? "").trim(); try { const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : /^\S+@\S+\.\S+$/.test(t) ? `mailto:${t}` : `https://${t}`); return ["http:", "https:", "mailto:"].includes(u.protocol) && t ? u.href : null; } catch { return null; } };

function rebuild(from, into) {
  for (const n of from.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) into.append(n.data);
    if (n.nodeType !== Node.ELEMENT_NODE || SKIP.has(n.nodeName.toUpperCase())) continue;
    const name = KEEP[n.nodeName], url = name === "a" ? safeUrl(n.getAttribute("href")) : null;
    if (!name || (name === "a" && !url)) { rebuild(n, into); continue; }
    const el = document.createElement(name);
    if (url) { el.href = url; el.target = "_blank"; el.rel = "noopener noreferrer"; }
    rebuild(n, el); into.append(el);
  }
  return into;
}
/** Veilige versie van een stuk HTML, als onderdeel om in te voegen. */
export const clean = (html) => rebuild(new DOMParser().parseFromString(html, "text/html").body, document.createDocumentFragment());
const htmlOf = (part) => { const d = document.createElement("div"); d.append(part); return d.innerHTML; };
export const fromText = (text) => { const f = document.createDocumentFragment(); String(text).split("\n").forEach((line, i) => { if (i) f.append(document.createElement("br")); f.append(line); }); return f; };

/** De gewone tekst die meegaat voor wie geen opmaak ziet. */
export function toText(root) {
  let out = "";
  const line = () => { if (out && !out.endsWith("\n")) out += "\n"; };
  (function walk(node, list) {
    let nr = 0;
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { out += n.data.replace(/\u00a0/g, " "); continue; }
      const name = n.nodeName;
      if (name === "BR") { out += "\n"; continue; }
      const block = ["DIV", "UL", "OL", "LI", "BLOCKQUOTE"].includes(name);
      if (block) line();
      if (name === "LI") out += list === "OL" ? `${++nr}. ` : "- ";
      // Een lege regel is in de browser een blok met alleen een regeleinde.
      if (name === "DIV" && n.childNodes.length === 1 && n.firstChild.nodeName === "BR") { out += "\n"; continue; }
      walk(n, name);
      if (name === "A" && n.textContent.trim() !== n.getAttribute("href") && !n.href.startsWith("mailto:") && safeUrl(n.textContent) !== n.href) out += ` (${n.getAttribute("href")})`;
      if (block) line();
    }
  })(root, "");
  return out;
}

/** Het tekstvak van een bericht, met of zonder opmaak. `area` blijft altijd de gewone tekst. */
export function createEditor(area, bar) {
  const box = document.createElement("div");
  box.className = "opmaak-vak"; box.contentEditable = "true"; box.hidden = true; box.setAttribute("role", "textbox"); box.setAttribute("aria-multiline", "true"); box.setAttribute("aria-label", "Bericht");
  area.after(box);
  const buttons = [["bold", "vet", "Vet"], ["italic", "cursief", "Cursief"], ["insertUnorderedList", "opsomming", "Lijst"], ["link", "link", "Link maken"]];
  const tools = document.createElement("span"); tools.hidden = true; tools.className = "opmaak-knoppen";
  tools.innerHTML = buttons.map(([k, t, l]) => `<button type="button" class="ghost" data-stijl="${k}" title="${l}" aria-label="${l}">${icoon(t)}</button>`).join("");
  const toggle = document.createElement("button"); toggle.type = "button"; toggle.className = "ghost"; toggle.innerHTML = `${icoon("opmaak")}Opmaak`; toggle.setAttribute("aria-pressed", "false");
  bar.append(toggle, tools);
  const changed = () => box.dispatchEvent(new Event("input", { bubbles: true }));
  const rich = () => !box.hidden;
  function show(on) { box.hidden = !on; area.hidden = on; tools.hidden = !on; toggle.setAttribute("aria-pressed", String(on)); }
  const sync = () => { if (rich()) area.value = toText(box); };
  function set(text, html) { area.value = text; box.replaceChildren(html ? clean(html) : ""); show(!!html); }
  function focus(start) {
    const el = rich() ? box : area; el.focus();
    if (start && rich()) getSelection().collapse(box, 0); else if (start) area.setSelectionRange(0, 0);
  }
  /** Op de plek van de cursor, zodat Ctrl+Z het ook weer weghaalt. */
  function insert(text, html) {
    focus();
    if (html && !rich()) turnOn();
    if (rich()) document.execCommand("insertHTML", false, htmlOf(html ? clean(html) : fromText(text)));
    else { area.setRangeText(text, area.selectionStart, area.selectionEnd, "end"); area.dispatchEvent(new Event("input", { bubbles: true })); }
  }
  function turnOn() { const at = area.selectionStart; box.replaceChildren(fromText(area.value)); show(true); box.focus(); if (!at) getSelection().collapse(box, 0); }
  toggle.onclick = () => {
    if (!rich()) turnOn();
    else { if (box.querySelector("b,i,u,a,ul,ol") && !confirm("Zonder opmaak verder? Vet, lijsten en links worden gewone tekst.")) return; sync(); show(false); area.focus(); }
    changed();
  };
  tools.addEventListener("pointerdown", (e) => e.preventDefault()); // de selectie in het bericht moet blijven staan
  tools.onclick = (e) => {
    const k = e.target.closest("[data-stijl]")?.dataset.stijl; if (!k) return;
    if (k !== "link") { box.focus(); return document.execCommand(k); }
    const sel = getSelection(), range = sel.rangeCount && box.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    const url = safeUrl(prompt("Adres van de link", "https://")); box.focus();
    if (!url || url === "https://") return;
    if (range) { sel.removeAllRanges(); sel.addRange(range); }
    if (sel.isCollapsed) { const a = document.createElement("a"); a.href = url; a.textContent = url; document.execCommand("insertHTML", false, htmlOf(clean(a.outerHTML))); }
    else document.execCommand("createLink", false, url);
  };
  box.addEventListener("paste", (e) => {
    e.preventDefault(); document.execCommand("insertHTML", false, htmlOf(fromText(e.clipboardData.getData("text/plain"))));
  });
  box.addEventListener("drop", (e) => e.preventDefault());
  box.addEventListener("click", (e) => { if (e.target.closest("a")) e.preventDefault(); });
  /** Vervangt de handtekening (of zet er een voor, als er nog geen was). false = die staat er zo niet meer, want zelf aangepast. */
  function swap(old, next) {
    if (!rich()) { if (!area.value.includes(old)) return false; area.value = area.value.replace(old, () => next); return true; }
    const wanted = [...fromText(old).childNodes].filter((n) => n.nodeName === "BR" || n.data), nodes = [...box.childNodes].filter((n) => n.nodeName !== "#text" || n.data);
    const at = nodes.findIndex((_, i) => wanted.every((w, j) => nodes[i + j]?.nodeName === w.nodeName && nodes[i + j].data === w.data));
    if (old && at < 0) return false;
    if (old) { nodes[at].before(fromText(next)); wanted.forEach((_, j) => nodes[at + j].remove()); } else box.prepend(fromText(next));
    return true;
  }
  return { set, focus, insert, swap, content: () => { sync(); return { text: area.value, ...(rich() ? { html: htmlOf(clean(box.innerHTML)) } : {}) }; } };
}
