/** Een nagekeken cloud met lange namen, voor het meten van het scherm Klaar voor mail naar buiten: het echt nakijken wacht op internet, en dat is er in een proef niet. */
export const mailklaarStand = (domein = "algemene-ledenvergadering-van-de-oudercommissie.voorbeeld.nl") => {
  const regel = (id: string, type: string, naam: string, waarde: string, nu: string, er?: string) => ({ id, type, naam, waarde, nu, ...(er ? { er } : {}) });
  const punten = [
    { id: "slot", stand: "stil", title: "Mail naar buiten is dicht", detail: "Er gaat niets naar buiten tot jij dat aanzet. Ook deze controle verstuurt geen bericht." },
    { id: "sleutel", stand: "goed", title: "Handtekening onder je mail (DKIM)", detail: "Er is een sleutel, en je cloud ondertekent er elk bericht mee." },
    { id: "certificaat", stand: "letop", title: "Mail aannemen over een veilige verbinding", detail: "Het certificaat verloopt binnenkort. Je cloud hoort het vanzelf te vernieuwen." },
    { id: "ptr", stand: "mis", title: "De naam bij je IP-adres", detail: `192.0.2.10 heeft nog niet de naam mail.${domein}. Veel mailservers weigeren je post dan. Je cloud kan dit zelf regelen.`, fix: "ptr" },
    { id: "dns", stand: "klaar", title: "De regels in je DNS", detail: "Ze liggen klaar. Zet ze er pas in als je mail wilt openen.", regels: [
      regel("mx", "MX", domein, `10 mail.${domein}`, "anders", `10 aspmx.l.google.com, 20 mail.${domein}`), regel("spf", "TXT", domein, "v=spf1 mx -all", "leeg"), regel("dkim", "TXT", `eigen._domainkey.${domein}`, `v=DKIM1; k=rsa; p=${"A".repeat(390)}`, "goed"),
      regel("sts-web", "CNAME", `mta-sts.${domein}`, `cloud.${domein}`, "stil"), regel("sts", "TXT", `_mta-sts.${domein}`, "v=STSv1; id=0123456789abcdef0123", "leeg"), regel("tlsrpt", "TXT", `_smtp._tls.${domein}`, `v=TLSRPTv1; rua=mailto:tls-rapporten@${domein}`, "leeg")] },
  ];
  return { open: false, zelf: false, reden: "", naast: false, beleid: { kies: "proef", sinds: Date.now(), tot: 0, domeinen: [{ domein, modus: "testing" }] },
    uitslag: { op: Date.now(), punten, streng: [{ domein, kan: false, waarom: "Nog niet elke server neemt mail aan over een veilige verbinding." }], ips: ["192.0.2.10", "2001:db8:1234:5678:9abc:def0:1234:5678"] },
    verslagen: { dagen: 90, bewaren: 90, goed: 12345, mis: 12, van: ["Google Inc.", "Microsoft Corporation", domein], fouten: [{ soort: "certificate-host-mismatch", keer: 12, server: `mail.${domein}` }] } };
};
