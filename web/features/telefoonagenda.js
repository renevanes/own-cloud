// Agenda's die al op de telefoon staan, zoals die van Google, vanzelf in je cloud (Instellingen, Telefoon, Agenda). De app leest ze
// (TelefoonAgenda.java), de cloud houdt ze bij (src/bijhouden/telefoon.ts). Kiezen gaat in hetzelfde venster als bij andere diensten.
const app = window.EigenPhone ?? null;

function maak({ api, esc, melding }, delen) {
  const kan = typeof app?.agendaBronnen === "function", nf = (n) => Number(n).toLocaleString("nl-NL");

  /** De app zegt welke agenda's er zijn, de cloud bewaart wat je kiest. Daarna haalt de app meteen op. */
  async function kies() {
    const b = JSON.parse(app.agendaBronnen()); if (!b) return;
    if (b.error) return melding(b.error);
    if (!b.agendas.length) return melding("Er staan geen agenda's op deze telefoon. Voeg je account toe bij de instellingen van je telefoon.");
    const { id } = await api(`/api/bijhouden/telefoon/${b.toestel}`, { method: "POST", body: { agendas: b.agendas } });
    await delen.bijhouden.kies(id, () => app.syncNow());
  }
  if (kan) {
    document.addEventListener("click", (e) => {
      const k = e.target.closest?.("#phoneApp [data-agendabron]"); if (!k) return;
      if (k.dataset.agendabron === "kies") return void kies().catch((err) => melding(err.message));
      k.disabled = true; k.textContent = "Bezig…"; app.syncNow();
    });
    window.addEventListener("eigenphone", (e) => {
      if (e.detail?.type !== "changed" || e.detail.flag !== "calendarIn") return;
      if (e.detail.denied) return melding("De app mag je agenda niet lezen. Je zet dat aan bij de instellingen van je telefoon: Apps, Eigen Cloud, Machtigingen.");
      const s = JSON.parse(app.info())?.calendarIn; if (s?.on && !s.agendas) void kies().catch((err) => melding(err.message)); // net aangezet
    });
  }

  return {
    kan,
    /** `a` komt van de app; een oudere app kent het niet. `sw` en `when` zijn van het scherm Telefoon. */
    blok: (a, sw, when) => !a || !kan ? "" : `${sw("calendarIn", a.on, "Ophalen uit Google en andere agenda's", "De agenda's die al op je telefoon staan, ook van Google, Samsung en Outlook, komen vanzelf in je cloud. Je hoeft nergens in te loggen.")}
      ${!a.on ? "" : `<div class="phone-sub">
        <p class="phone-state${a.error ? " warn" : ""}">${a.error ? esc(a.error) : !a.agendas ? "Kies nog welke agenda's meedoen." : `${a.count === 1 ? "1 afspraak" : `${nf(a.count)} afspraken`} · bijgewerkt ${when(a.last)}`}</p>
        <div class="row-actions"><button type="button" class="${a.agendas ? "ghost" : "primary"}" data-agendabron="kies">Agenda's kiezen</button>${a.agendas ? '<button type="button" class="ghost" data-agendabron="nu">Nu ophalen</button>' : ""}</div></div>`}`,
  };
}

export const onderdeel = { maak };
