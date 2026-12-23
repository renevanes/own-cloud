import { icoon } from "/shared/iconen.js";
/** Meerdere berichten tegelijk kiezen en verplaatsen, lezen of een label geven. */
export function createSelectie({ api, lijst, melding, labels }) {
  const box = document.querySelector("#selectieBalk"), chosen = new Set();
  let active = false;
  const stop = () => { active = false; chosen.clear(); lijst.draw(); };
  const count = (n) => (n === 1 ? "1 bericht" : `${n} berichten`);
  function bar() {
    const items = lijst.items(), here = new Set(items.map((m) => m.id));
    for (const id of chosen) if (!here.has(id)) chosen.delete(id);
    box.hidden = !active; if (!active) return;
    const picked = items.filter((m) => chosen.has(m.id)), unread = picked.some((m) => !m.is_read), trash = picked.length && picked.every((m) => m.folder === "trash"), archived = picked.length && picked.every((m) => ["archive", "trash", "spam"].includes(m.folder));
    const knop = (act, icon, label) => `<button type="button" class="ghost" data-doe="${act}" title="${label}" aria-label="${label}" ${chosen.size || act === "alles" || act === "klaar" ? "" : "disabled"}>${icoon(icon)}</button>`;
    box.innerHTML = `<b role="status">${chosen.size ? chosen.size : "Kies"}</b>${knop("alles", "taken", "Alles in de lijst")}${archived ? knop("inbox", "inbox", "Naar inbox") : knop("archive", "archief", "Archiveren")}${knop(unread ? "read" : "unread", unread ? "vink" : "ongelezen", unread ? "Markeren als gelezen" : "Markeren als ongelezen")}${knop("label", "label", "Label geven")}${trash ? "" : knop("trash", "prullenbak", "Verwijderen")}${knop("klaar", "sluit", "Klaar met kiezen")}`;
  }
  async function send(body) {
    // De server neemt er 200 tegelijk.
    const ids = [...chosen], before = [];
    for (let i = 0; i < ids.length; i += 200) before.push(...(await api("/api/mail/bulk", { method: "POST", body: { ids: ids.slice(i, i + 200), ...body } })).before);
    return before;
  }
  async function undo(before) {
    for (const folder of new Set(before.map((m) => m.folder))) {
      const ids = before.filter((m) => m.folder === folder).map((m) => m.id);
      for (let i = 0; i < ids.length; i += 200) await api("/api/mail/bulk", { method: "POST", body: { ids: ids.slice(i, i + 200), folder } });
    }
    for (const m of before) if (m.until > Date.now()) await api(`/api/mail/messages/${m.id}/snooze`, { method: "POST", body: { until: m.until } });
    await lijst.changed();
  }
  box.onclick = async (e) => {
    const act = e.target.closest("[data-doe]")?.dataset.doe; if (!act) return;
    if (act === "klaar") return stop();
    if (act === "alles") { const items = lijst.items(), full = items.every((m) => chosen.has(m.id)); chosen.clear(); if (!full) for (const m of items) chosen.add(m.id); return lijst.draw(); }
    if (act === "label") { if (await labels.pick([...chosen])) { melding("Label gegeven."); stop(); } return; }
    box.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      if (act === "read" || act === "unread") { await send({ is_read: act === "read" }); stop(); return await lijst.changed(); }
      const before = await send({ folder: act });
      stop(); lijst.shut();
      melding(`${count(before.length)} ${{ archive: "gearchiveerd", inbox: "terug in je inbox", trash: "naar de prullenbak" }[act]}.`, () => undo(before));
      await lijst.changed();
    } catch (err) { melding(err.message); lijst.draw(); }
  };
  return { on: () => active, has: (id) => chosen.has(id), bar, start: () => { active = !active; if (!active) chosen.clear(); lijst.draw(); },
    toggle: (id) => { active = true; if (!chosen.delete(id)) chosen.add(id); if (!chosen.size) active = false; lijst.draw(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createSelectie({ ...c, labels: delen.labels }) };
