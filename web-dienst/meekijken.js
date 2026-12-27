// Meekijken bij een klant: maakt een link naar zijn cloud die bewijst wie jij bent. De klant geeft zelf de code (src/broker/meekijken.ts).
export const meekijkBlok = (mag) => (mag ? `<div class="actions" id="meekijk"><button type="button" class="btn small" data-meekijk>Meekijken…</button></div>` : "");

export function meekijkKnop(g, el, pad) {
  const { $, esc, api, busy } = g, blok = $("#meekijk", el);
  if (!blok) return;
  $("[data-meekijk]", blok).onclick = (e) => busy(e.currentTarget, async () => {
    const { url } = await api(pad, { body: {} });
    blok.innerHTML = `<div class="note"><p>Vraag de klant om een code. In zijn app staat dat bij Instellingen, onder zijn naam: Laten meekijken. De klant kiest wat je ziet en hoe lang, en kan alles teruglezen.</p>
      <a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Code invullen</a> <small class="muted">Werkt tien minuten.</small></div>`;
  });
}
