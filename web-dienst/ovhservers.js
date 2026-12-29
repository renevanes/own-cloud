// Servers bij OVHcloud, onder Aanbod: kopen aan of uit, wat er staat en waar jij iets moet doen (src/broker/ovh).
const BEHEER = "https://manager.eu.ovhcloud.com/", KORT = 6;

export async function ovhServers(g, box) {
  const { $$, esc, api, busy, toast, euro, dateStr, confirmDlg, setMsg } = g;
  const teken = (r) => {
    if (!r.gekoppeld && !r.servers.length) {
      box.innerHTML = `<p class="note">Nog niet gekoppeld. In de app bij <b>Je dienst</b>, onder <b>Servers voor klanten</b>, vul je de sleutels van OVHcloud in.</p>`;
      return;
    }
    const uit = r.eigenaar ? "" : "disabled";
    const regel = (s) => {
      const huur = [`${esc(s.formaat)} in ${esc(s.plek)}`, `${euro(s.prijs)} per maand`, s.betaaldTot ? (s.stopt ? `stopt op ${dateStr(s.betaaldTot)}` : `betaald tot ${dateStr(s.betaaldTot)}`) : "", s.vastTot ? `ligt vast tot ${dateStr(s.vastTot)}` : ""].filter(Boolean).join(" · ");
      return `<li><div class="item"><span class="title">${esc(s.klant?.domein ?? s.naam ?? "Server")}</span><span class="sub">${huur}</span>
        ${s.fout ? `<span class="sub">${esc(s.fout)}</span>` : ""}
        ${s.vastleggen ? `<span class="sub">Deze klant ligt een jaar vast. Leg de server bij OVHcloud ook een jaar vast: dat scheelt ${euro(s.vastleggen.scheelt)} per maand. <a class="link" href="${BEHEER}" target="_blank" rel="noopener">OVHcloud openen</a></span>` : ""}
        <span class="end"><span class="chip${s.stand === "nakijken" ? " warn" : ""}">${esc(s.statusLabel)}</span></span></div>
        ${s.stand === "nakijken" && r.eigenaar ? `<form class="fields" data-kijk="${esc(s.id)}"><label>Bestelnummer bij OVHcloud<input name="nummer" inputmode="numeric" value="${esc(s.bestelling ?? "")}" style="max-width:12em"></label>
          <div class="row"><button class="btn small">Verder met dit nummer</button><button type="button" class="btn small" data-niets>Er is niets gekocht</button><a class="link" href="${BEHEER}" target="_blank" rel="noopener">Nakijken bij OVHcloud</a></div><p class="msg"></p></form>` : ""}</li>`;
    };
    // Waar je iets moet doen staat bovenaan.
    const haast = (s) => (s.stand === "nakijken" ? 0 : s.fout ? 1 : s.vastleggen ? 2 : 3), lijst = [...r.servers].sort((a, b) => haast(a) - haast(b));
    box.innerHTML = `<form class="panel fields" data-kopen><p style="margin:0">Je Dienst huurt hier servers voor klanten, op jouw rekening bij OVHcloud. Stopt een klant, dan wordt zijn server gewist. De volgende klant krijgt hem, of de huur loopt af.</p>
        <label class="check"><input type="checkbox" name="aan"${r.kopen.aan ? " checked" : ""} ${uit}> <span>Mijn Dienst mag servers kopen als een betaalde bestelling erom vraagt</span></label>
        <label>Hooguit zoveel nieuwe servers in dertig dagen<input name="hoogstens" type="number" min="1" max="${r.max}" value="${r.kopen.hoogstens}" ${uit} style="max-width:7em"><small class="muted">In de afgelopen dertig dagen: ${r.gekocht}.</small></label>
        ${r.eigenaar ? `<div class="row"><button class="btn primary">Opslaan</button></div>` : `<p class="hint">Alleen een eigenaar kan dit wijzigen.</p>`}<p class="msg"></p></form>
      ${lijst.length ? `<ul class="list">${lijst.slice(0, KORT).map(regel).join("")}</ul>${lijst.length > KORT ? `<details><summary>Nog ${lijst.length - KORT} servers</summary><ul class="list">${lijst.slice(KORT).map(regel).join("")}</ul></details>` : ""}` : `<p class="hint">Er staan nog geen servers.</p>`}`;
    const doe = (knop, pad, method, body, klaar, waar) => busy(knop, async () => { try { teken(await api(pad, { method, body })); toast(klaar); } catch (e) { setMsg(waar.querySelector(".msg"), e.message); } });
    const f = box.querySelector("[data-kopen]");
    f.onsubmit = async (e) => {
      e.preventDefault();
      const aan = f.aan.checked;
      if (aan && !r.kopen.aan && !(await confirmDlg("Servers laten kopen?", "Je Dienst koopt dan vanzelf een server bij OVHcloud als een betaalde bestelling erom vraagt, en betaalt met de betaalmethode die daar als voorkeur staat. OVHcloud levert meteen, dus je ziet af van je bedenktijd bij hen.", "Aanzetten"))) return;
      await doe(f.querySelector("button.primary"), "/v1/admin/ovh", "PUT", { aan, hoogstens: Number(f.hoogstens.value) }, "Opgeslagen", f);
    };
    $$("[data-kijk]", box).forEach((k) => {
      const pad = `/v1/admin/ovh/${encodeURIComponent(k.dataset.kijk)}/nakijken`;
      k.onsubmit = (e) => { e.preventDefault(); return doe(e.submitter, pad, "POST", { bestelling: Number(k.nummer.value) }, "We kijken of hij geleverd is", k); };
      k.querySelector("[data-niets]").onclick = async (e) => {
        if (await confirmDlg("Is er niets gekocht?", "Kijk dit eerst na bij OVHcloud. Staat er toch een bestelling, dan betaal je voor een server die je Dienst niet meer kent.", "Er is niets gekocht", true)) await doe(e.target, pad, "POST", { weg: true }, "Weggehaald", k);
      };
    });
  };
  teken(await api("/v1/admin/ovh"));
}
