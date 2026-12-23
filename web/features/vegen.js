import { icoon } from "/shared/iconen.js";

/**
 * Een regel in een lijst opzij vegen met je vinger. `acties(regel)` geeft wat er kan: { links, rechts }, elk
 * { icoon, tekst, kleur, doe } of niets. Alles wat je kunt vegen kan ook met een gewone knop; met een muis gebeurt er niets.
 */
export function veegbaar(lijst, regel, acties) {
  let v = null, geveegd = false;
  lijst.classList.add("veegbaar");

  const weg = (s) => { s.achter?.remove(); s.li.classList.remove("veegt"); s.li.style.transform = s.li.style.transition = s.li.style.visibility = ""; };
  function toon(s) {
    s.kant = s.x > 0 ? "rechts" : "links"; const a = s.kan[s.kant];
    if (!s.achter) { s.achter = document.createElement("li"); s.achter.setAttribute("aria-hidden", "true"); lijst.append(s.achter); s.achter.style.top = `${s.li.offsetTop}px`; s.achter.style.height = `${s.li.offsetHeight}px`; }
    s.achter.className = `veeg-achter ${s.kant} ${a?.kleur ?? ""}${Math.abs(s.x) >= s.ver ? " ver" : ""}`;
    if (s.getoond !== s.kant) { s.getoond = s.kant; s.achter.innerHTML = a ? `${icoon(a.icoon)}<span>${a.tekst}</span>` : ""; }
    s.li.style.transform = `translateX(${a ? s.x : s.x / 6}px)`; // kan het niet, dan geeft hij alleen een beetje mee
  }

  lijst.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !e.isPrimary || v) return;
    const li = e.target.closest(regel), kan = li && acties(li);
    if (!kan || !(kan.links || kan.rechts)) return;
    v = { li, kan, id: e.pointerId, van: [e.clientX, e.clientY], x: 0, ver: Math.min(110, li.offsetWidth * 0.3), zoom: Number(getComputedStyle(document.body).zoom) || 1 };
  });
  lijst.addEventListener("pointermove", (e) => {
    if (!v || e.pointerId !== v.id) return;
    const dx = (e.clientX - v.van[0]) / v.zoom, dy = (e.clientY - v.van[1]) / v.zoom;
    if (!v.bezig) {
      if (Math.abs(dy) > 12) { v = null; return; } // op en neer is gewoon scrollen
      if (Math.abs(dx) < 12) return;
      v.bezig = true; v.li.classList.add("veegt"); lijst.setPointerCapture(e.pointerId);
    }
    v.x = dx; toon(v);
  });
  const los = (e) => {
    if (!v || e.pointerId !== v.id) return;
    const s = v; v = null;
    if (!s.bezig) return;
    geveegd = true; setTimeout(() => { geveegd = false; }, 60); // loslaten is geen tik op de regel
    const a = s.kan[s.kant], door = e.type === "pointerup" && a && Math.abs(s.x) >= s.ver, duur = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 160;
    s.li.style.transition = `transform ${duur}ms ease-out`; s.li.style.transform = door ? `translateX(${s.x > 0 ? 100 : -100}%)` : "";
    setTimeout(async () => {
      // Vanaf hier mag de lijst opnieuw getekend worden; tot dat gebeurt blijft de weggeveegde regel uit beeld.
      if (door) { s.li.classList.remove("veegt"); s.li.style.visibility = "hidden"; }
      try { if (door) await a.doe(); } finally { weg(s); }
    }, duur);
  };
  lijst.addEventListener("pointerup", los); lijst.addEventListener("pointercancel", los);
  lijst.addEventListener("click", (e) => { if (geveegd) { e.preventDefault(); e.stopPropagation(); } }, true);
}
