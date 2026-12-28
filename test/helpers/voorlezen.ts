/**
 * Zoekt wat je zonder muis of zonder scherm niet kunt gebruiken: een venster, knop of veld zonder naam, iets waar je alleen met de muis op kunt
 * klikken, een knop die te klein is om te raken, een stand die je alleen ziet, en een melding die niemand voorleest. Draait in de pagina, net als
 * `buitenKader` (kaders.ts), en gaat daar vanzelf mee: wie een scherm op zijn kaders nakijkt, kijkt ook hiernaar.
 */
export function onhoorbaar(): string[] {
  const uit = new Set<string>(), top = [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.querySelector("main:not([hidden])") ?? document.body;
  const zichtbaar = (e: Element) => (e as any).checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1;
  const wie = (e: Element) => { const k = e.cloneNode(true) as Element; k.querySelectorAll("svg").forEach((s) => s.remove()); return k.outerHTML.replace(/\s+/g, " ").slice(0, 140); };
  const tekst = (e: Element) => {
    const k = e.cloneNode(true) as Element; k.querySelectorAll("svg, [aria-hidden=true], [hidden]").forEach((x) => x.remove());
    return `${k.textContent} ${[...k.querySelectorAll("img[alt], [aria-label]")].map((x) => x.getAttribute("alt") ?? x.getAttribute("aria-label")).join(" ")}`.trim();
  };
  const verwijst = (e: Element) => (e.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => (id && document.getElementById(id)?.textContent) || "").join(" ").trim();
  const eigenNaam = (e: Element) => verwijst(e) || e.getAttribute("aria-label")?.trim() || (e as HTMLElement).title.trim();
  if (top.matches("dialog") && !eigenNaam(top)) uit.add(`venster zonder naam: dialog#${top.id}`);
  const BEDIENBAAR = "a[href], button, input, select, textarea, summary, label, [tabindex], [contenteditable], iframe, audio, video";
  for (const e of top.querySelectorAll<HTMLElement>("*")) {
    if (e.closest("svg") || !zichtbaar(e)) continue;
    if (getComputedStyle(e).cursor === "pointer" && getComputedStyle(e.parentElement!).cursor !== "pointer" && !e.closest(BEDIENBAAR) && !e.querySelector(BEDIENBAAR)) uit.add(`alleen met de muis te gebruiken: ${wie(e)}`);
    if (e.matches("button, a[href], summary, [role=button], [role=checkbox], [role=radio], [role=tab]")) {
      if (!eigenNaam(e) && !/[\p{L}\p{N}]/u.test(tekst(e)) && !(e as HTMLButtonElement).labels?.length) uit.add(`knop zonder naam: ${wie(e)}`);
      const r = e.getBoundingClientRect(); if ((r.width < 23.5 || r.height < 23.5) && getComputedStyle(e).display !== "inline") uit.add(`knop van ${Math.round(r.width)} bij ${Math.round(r.height)}, minstens 24 bij 24: ${wie(e)}`);
      if (e.matches(".active, .on, .gekozen, .actief") && !["aria-current", "aria-pressed", "aria-selected", "aria-checked", "aria-expanded"].some((a) => e.hasAttribute(a))) uit.add(`welke gekozen is, zie je alleen: ${wie(e)}`);
    }
    if (e.matches("input:not([type=hidden]), select, textarea") && !(e as HTMLInputElement).labels?.length && !eigenNaam(e)) uit.add(`veld zonder naam: ${wie(e)}`);
    if (e.matches("p.error, .form-msg") && e.textContent!.trim() && !e.closest("[role=status], [role=alert], [aria-live]")) uit.add(`melding die niemand voorleest: ${wie(e)}`);
  }
  return [...uit];
}
