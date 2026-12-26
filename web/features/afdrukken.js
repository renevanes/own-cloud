/** Een bericht afdrukken of als pdf bewaren: in de browser via een onzichtbaar vel, in de app via het afdrukvenster van de telefoon. */
const STIJL = "body{font:14px/1.45 system-ui,sans-serif;color:#111;margin:0}h1{font-size:19px;margin:0 0 8px}.kop{border-bottom:1px solid #bbb;padding-bottom:10px;margin-bottom:14px;color:#444}pre{white-space:pre-wrap;font:inherit;overflow-wrap:anywhere}img{max-width:100%;height:auto}@page{margin:16mm}";
function createAfdrukken({ esc, melding }) {
  function print(titel, inhoud, stijl = "") {
    const app = window.EigenPhone, kan = typeof app?.printHtml === "function";
    if (app && !kan) return melding("Werk de app bij om te kunnen afdrukken.");
    // Niets van buiten en geen scripts: een afgedrukt bericht verraadt de afzender niets.
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><title>${esc(titel)}</title><style>${STIJL}${stijl}</style></head><body>${inhoud}</body></html>`;
    if (kan) return app.printHtml(titel, html);
    document.querySelector("#afdrukvel")?.remove();
    const vel = document.createElement("iframe"); vel.id = "afdrukvel"; vel.setAttribute("sandbox", "allow-same-origin allow-modals"); vel.setAttribute("aria-hidden", "true"); vel.tabIndex = -1;
    vel.style.cssText = "position:fixed;left:-10000px;width:800px;height:1000px;border:0"; vel.srcdoc = html;
    vel.onload = () => { vel.contentWindow.focus(); vel.contentWindow.print(); };
    document.body.append(vel);
  }
  return {
    /** Een eigen vel, bijvoorbeeld een blad met een code; `stijl` komt na de gewone opmaak. */
    print,
    knop: () => `<br><button type="button" class="link" data-afdrukken>Afdrukken</button>`,
    /** Vangt de tik op de knop hierboven in een geopend bericht. */
    tik(e, m, datum) {
      if (!e.target.closest("[data-afdrukken]")) return false;
      const naam = (a) => esc(a.name ? `${a.name} <${a.address}>` : a.address), regel = (k, w) => (w ? `<div>${k}: ${w}</div>` : "");
      print(m.subject || "Bericht", `<h1>${esc(m.subject)}</h1><div class="kop">${regel("Van", naam({ name: m.from_name, address: m.from_addr }))}${regel("Aan", JSON.parse(m.to_addrs || "[]").map(naam).join(", "))}${regel("Datum", esc(datum(m.date)))}${regel("Bijlagen", m.attachments.map((a) => esc(a.filename)).join(", "))}</div>${m.body_html || `<pre>${esc(m.body_text)}</pre>`}`);
      return true;
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createAfdrukken };
