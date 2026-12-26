/**
 * Terug naar een eerdere versie van Eigen Cloud: het uitklapblok onder Software bij Waar draait je cloud (src/cluster/vorige.ts).
 * De server zegt welke versies mogen; hier staat alleen de keuze.
 */
function maak({ api, esc }) {
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long" });
  const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  let getekend = null, stil = [];

  return {
    /** De regel onder het versienummer als er iets met teruggaan speelt, anders null. */
    regel(u) {
      if (u.running?.terug) return `Je cloud gaat terug naar versie <b>${esc(u.running.version)}</b>. Dat duurt een paar minuten.`;
      if (u.running) return null;
      if (u.failed?.backup) return `<span class="error">Teruggaan naar versie ${esc(u.failed.version)} is gestopt, want de back-up vooraf lukte niet.</span> Hieronder kan het ook zonder.`;
      if (u.failed?.terug) return `<span class="error">Teruggaan naar versie ${esc(u.failed.version)} lukte niet op ${esc(u.failed.node)} (${esc(u.failed.error)}).</span>`;
      if (u.teruggegaan) return `Je ging terug van versie ${esc(u.teruggegaan.van)}. Nieuwe versies wachten tot <b>${esc(dag(u.teruggegaan.tot))}</b>. Eerder kan met Nu bijwerken.`;
      return null;
    },
    /** Het scherm ververst elke paar tellen; een open keuze blijft staan zolang de lijst hetzelfde is. */
    teken(u, herlaad) {
      const plek = document.querySelector("#vorigeVersie"), kan = u.running ? [] : u.terug ?? [], zonder = !!u.failed?.backup, stand = JSON.stringify([kan.map((k) => k.version), zonder]);
      stil = u.stil ?? [];
      if (stand === getekend) return;
      getekend = stand;
      plek.innerHTML = !kan.length ? "" : `<details class="fold"><summary>Terug naar een eerdere versie</summary><form class="policy">
        <label>Versie<select name="versie">${kan.map((k) => `<option value="${esc(k.version)}">${esc(k.version)}, tot ${esc(moment(k.laatst))}</option>`).join("")}</select></label>
        <p class="muted"><small>Voor als een nieuwe versie tegenvalt. Je gegevens blijven staan. Wat je maakte met iets dat er toen nog niet was, zie je weer na het bijwerken. De app op je telefoon blijft op zijn eigen versie.</small></p>
        ${zonder ? `<label class="check"><input type="checkbox" name="zonder"> Doorgaan zonder back-up. Je gegevens blijven op je servers staan.</label>` : ""}
        <div class="row-actions"><button class="ghost">Teruggaan</button></div><p class="form-msg" role="status"></p></form></details>`;
      const f = plek.querySelector("form");
      if (f) f.onsubmit = async (e) => {
        e.preventDefault();
        const versie = f.elements.versie.value, knop = f.querySelector("button"), msg = f.querySelector(".form-msg");
        const zonderBackup = !!f.elements.zonder?.checked;
        const uitleg = [`Terug naar versie ${versie}?`, zonderBackup ? "Er komt vooraf geen back-up. Je servers gaan één voor één terug." : "Eerst komt er een back-up. Daarna gaan je servers één voor één terug.",
          ...(stil.length ? [`${stil.join(", ")} antwoordt nu niet en volgt zodra hij weer meedoet. Je cloud is een paar minuten weg.`] : []), "Nieuwe versies wachten daarna een week."];
        if (!confirm(uitleg.join("\n\n"))) return;
        knop.disabled = true;
        try { await api("/api/cluster/terug", { method: "POST", body: { version: versie, ...(zonderBackup ? { zonderBackup } : {}) } }); await herlaad(); }
        catch (err) { msg.textContent = err.message; msg.className = "form-msg error"; } finally { knop.disabled = false; }
      };
    },
  };
}

export const onderdeel = { maak };
