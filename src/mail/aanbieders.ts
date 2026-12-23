/**
 * Postvakken die je naar Eigen Cloud kunt kopiëren. Je eerste Gmail kan ook via de eigen koppeling (src/gmail), die ook je
 * Google-agenda volgt; een tweede Gmail, of één keer ophalen, gaat zoals bij elke andere aanbieder.
 * Servernamen en inlogregels volgens de aanbieders zelf, nagekeken op 23-12-2026:
 *  Microsoft  https://support.microsoft.com/en-us/outlook/pop-imap-and-smtp-settings-for-outlook-com (alleen inloggen via Microsoft)
 *  iCloud     https://support.apple.com/en-us/102525
 *  Yahoo      https://help.yahoo.com/kb/SLN4075.html
 *  KPN        https://www.kpn.com/service/ugs/instellen-e-mail-laptop-pc (Mail en Cloud: https://community.kpn.com, kpn-mail-en-cloud-10)
 *  Fastmail   https://www.fastmail.com/help/articles/1500000278342/
 *  GMX        https://support.gmx.com/pop-imap/imap/server.html
 *  Ziggo      https://www.getmailbird.com/setup/nl/access-ziggo-nl-via-imap-smtp (de eigen pagina was niet op te halen)
 */
export interface Aanbieder {
  id: string;
  name: string;
  host?: string;
  /** Adressen met dit domein horen bij deze aanbieder. */
  domains: string[];
  login: "wachtwoord" | "microsoft";
  help: string;
  link?: { url: string; label: string };
}

export const AANBIEDERS: Aanbieder[] = [
  { id: "gmail", name: "Gmail (ook Google Workspace)", host: "imap.gmail.com", login: "wachtwoord", domains: ["gmail.com", "googlemail.com"],
    help: "Gebruik een app-wachtwoord van Google (16 letters), niet je gewone wachtwoord. Daarvoor moet verificatie in twee stappen aan staan.",
    link: { url: "https://myaccount.google.com/apppasswords", label: "App-wachtwoord maken" } },
  { id: "microsoft", name: "Microsoft (Outlook, Hotmail, Live, Microsoft 365)", host: "outlook.office365.com", login: "microsoft",
    domains: ["outlook.com", "outlook.nl", "hotmail.com", "hotmail.nl", "live.com", "live.nl", "msn.com"],
    help: "Je logt in bij Microsoft zelf; je wachtwoord komt nooit in je cloud. Zet eerst in Outlook op het web bij Instellingen → E-mail → Doorsturen en IMAP de toegang via IMAP aan.",
    link: { url: "https://outlook.live.com/mail/", label: "Outlook openen" } },
  { id: "icloud", name: "Apple iCloud", host: "imap.mail.me.com", login: "wachtwoord", domains: ["icloud.com", "me.com", "mac.com"],
    help: "Gebruik een appspecifiek wachtwoord van Apple, niet je gewone wachtwoord.", link: { url: "https://account.apple.com", label: "Appspecifiek wachtwoord maken" } },
  { id: "yahoo", name: "Yahoo Mail", host: "imap.mail.yahoo.com", login: "wachtwoord", domains: ["yahoo.com", "yahoo.nl", "ymail.com", "rocketmail.com"],
    help: "Gebruik een app-wachtwoord van Yahoo, niet je gewone wachtwoord.", link: { url: "https://help.yahoo.com/kb/SLN15241.html", label: "Zo maak je een app-wachtwoord" } },
  { id: "ziggo", name: "Ziggo", host: "imap.ziggo.nl", login: "wachtwoord", domains: ["ziggo.nl", "ziggomail.com", "home.nl", "upcmail.nl", "casema.nl", "multiweb.nl"],
    help: "Gebruik het wachtwoord van dit e-mailadres." },
  { id: "kpn", name: "KPN Mail", host: "imap.kpnmail.nl", login: "wachtwoord", domains: ["kpnmail.nl", "kpnplanet.nl", "planet.nl", "hetnet.nl", "telfort.nl", "xs4all.nl"],
    help: "Gebruik het wachtwoord van dit e-mailadres. Is je mail al verhuisd naar KPN Mail en Cloud? Kies dan die." },
  { id: "kpn-cloud", name: "KPN Mail en Cloud", host: "imap.mailencloud.kpn.com", login: "wachtwoord", domains: [],
    help: "Stel bij KPN eerst een IMAP/SMTP-wachtwoord in, bij Beheer mailbox → Geavanceerde instellingen. Dat vul je hier in.",
    link: { url: "https://instellingen.mailencloud.kpn.com", label: "Instellingen van KPN openen" } },
  { id: "fastmail", name: "Fastmail", host: "imap.fastmail.com", login: "wachtwoord", domains: ["fastmail.com", "fastmail.fm"],
    help: "Gebruik een app-wachtwoord van Fastmail, niet je gewone wachtwoord." },
  { id: "gmx", name: "GMX", host: "imap.gmx.com", login: "wachtwoord", domains: ["gmx.com"],
    help: "Gebruik het wachtwoord van dit e-mailadres, of een app-wachtwoord als je bij GMX een tweede inlogstap hebt." },
  { id: "anders", name: "Andere aanbieder", login: "wachtwoord", domains: [],
    help: "Zoek bij je aanbieder naar 'IMAP-server' of 'inkomende mail'. Werkt met elke aanbieder die IMAP over poort 993 aanbiedt." },
];

export const aanbieder = (id: string) => AANBIEDERS.find((a) => a.id === id);
