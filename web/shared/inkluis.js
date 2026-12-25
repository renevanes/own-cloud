/** Een uitbreiding waarvan het scherm in de kluis staat: meteen doorsturen, en een knop voor als je hier terugkomt. */
export const inKluis = (id, uitleg) => ({
  maak: ({ root, esc, me }) => ({
    show() {
      const naam = me()?.uitbreidingen?.find((u) => u.id === id)?.naam ?? "Kluis";
      root.innerHTML = `<h2>${esc(naam)}</h2><p class="muted">${esc(uitleg)}</p><p><a class="btn primary" href="/kluis/#${id}">Openen in je kluis</a></p>`; root.querySelector("a").click();
    },
  }),
});
