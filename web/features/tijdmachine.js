const WAAROM = { verwijderd: "Verwijderd", "in prullenbak": "In de prullenbak", gewijzigd: "Gewijzigd" };

/** Contacten, notities en taken in de tijdmachine (src/cluster/tijdmachine-lijsten.ts); de rest van het scherm staat in schermen/tijdmachine.js. */
export function createTijdmachine({ esc, datum }) {
  const waarom = (reden) => WAAROM[reden] ?? reden;
  const groep = (titel, k, items, regel) => (items?.length ? `<div class="tm-group"><h3>${titel} <button type="button" class="ghost" data-all="${k}">Alles</button></h3><ul class="tm-items">${items.map((x) => {
    const [naam, sub] = regel(x);
    return `<li><label><input type="checkbox" data-${k}="${esc(x.id)}"><span><b>${esc(naam)}</b><br><small class="muted">${esc(sub)}</small></span><span class="why">${waarom(x.reason)}</span></label></li>`;
  }).join("")}</ul></div>` : "");
  const groepen = (items) => groep("Contacten", "c", items.contacts, (c) => [c.name, [c.email, c.phone].filter(Boolean).join(" · ")])
    + groep("Notities", "n", items.notes, (n) => [n.title || n.body, `${n.title ? `${n.body} · ` : ""}${datum(n.updated)}`])
    + groep("Taken", "t", items.tasks, (t) => [t.title, [t.due && datum(new Date(`${t.due}T12:00`).getTime()), t.list].filter(Boolean).join(" · ")]);
  function verslag(r) {
    const wat = [r.messages && (r.messages === 1 ? "1 mail" : `${r.messages} mails`), r.events && (r.events === 1 ? "1 afspraak" : `${r.events} afspraken`), r.photos && (r.photos === 1 ? "1 foto" : `${r.photos} foto's`),
      r.files && (r.files === 1 ? "1 bestand" : `${r.files} bestanden`), r.contacts && (r.contacts === 1 ? "1 contact" : `${r.contacts} contacten`), r.notes && (r.notes === 1 ? "1 notitie" : `${r.notes} notities`), r.tasks && (r.tasks === 1 ? "1 taak" : `${r.tasks} taken`)];
    return `Teruggezet: ${wat.filter(Boolean).join(", ") || "niets"}.`;
  }
  return { groepen, verslag, waarom };
}

export const onderdeel = { maak: createTijdmachine };
