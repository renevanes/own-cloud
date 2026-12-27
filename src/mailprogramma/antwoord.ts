/**
 * Wat een mailprogramma terugkrijgt als het vraagt met welke servers het moet praten. Alleen tekst: geen database en geen netwerk.
 *
 * - Thunderbird en veel andere: een vast bestand (https://wiki.mozilla.org/Thunderbird:Autoconfiguration:ConfigFileFormat).
 * - Outlook: een vraag met het adres erin, "Autodiscover" (https://learn.microsoft.com/previous-versions/office/office-2007-resource-kit/cc511507(v=office.12)).
 *
 * Het antwoord is voor elk adres hetzelfde. Zo is er niet aan te zien welke adressen bestaan, en er staat nooit een wachtwoord in.
 */
export interface Servers { /** Zoals het programma het account noemt. */ naam: string; host: string; imap: number; smtp: number }

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const KOP = '<?xml version="1.0" encoding="utf-8"?>\n';

export function voorThunderbird(domein: string, s: Servers): string {
  const server = (soort: string, type: string, poort: number) => `    <${soort} type="${type}">
      <hostname>${xml(s.host)}</hostname>
      <port>${poort}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </${soort}>
`;
  return `${KOP}<clientConfig version="1.1">
  <emailProvider id="${xml(domein)}">
    <domain>${xml(domein)}</domain>
    <displayName>${xml(s.naam)}</displayName>
    <displayShortName>${xml(s.naam)}</displayShortName>
${server("incomingServer", "imap", s.imap)}${server("outgoingServer", "smtp", s.smtp)}  </emailProvider>
</clientConfig>
`;
}

// De naamruimtes beginnen met http://: het zijn namen, geen adressen om te openen.
const BUITEN = "http://schemas.microsoft.com/exchange/autodiscover/responseschema/2006", BINNEN = "http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a";

export function voorOutlook(adres: string, s: Servers): string {
  // De inlognaam moet erbij: zonder vult Outlook alleen het deel vóór de @ in.
  const deel = (type: string, poort: number, extra = "") => `      <Protocol>
        <Type>${type}</Type>
        <Server>${xml(s.host)}</Server>
        <Port>${poort}</Port>
        <LoginName>${xml(adres)}</LoginName>
        <DomainRequired>off</DomainRequired>
        <SPA>off</SPA>
        <SSL>on</SSL>
        <Encryption>SSL</Encryption>
        <AuthRequired>on</AuthRequired>
${extra}      </Protocol>
`;
  return `${KOP}<Autodiscover xmlns="${BUITEN}">
  <Response xmlns="${BINNEN}">
    <Account>
      <AccountType>email</AccountType>
      <Action>settings</Action>
${deel("IMAP", s.imap)}${deel("SMTP", s.smtp, "        <UsePOPAuth>on</UsePOPAuth>\n        <SMTPLast>off</SMTPLast>\n")}    </Account>
  </Response>
</Autodiscover>
`;
}

/** 600: de vraag klopt niet. 601: gevraagd naar iets wat deze cloud niet heeft, zoals een Exchange-koppeling voor telefoons. */
export function outlookFout(code: 600 | 601, nu = new Date()): string {
  return `${KOP}<Autodiscover xmlns="${BUITEN}">
  <Response>
    <Error Time="${nu.toISOString().slice(11, 19)}" Id="1">
      <ErrorCode>${code}</ErrorCode>
      <Message>${code === 600 ? "Invalid Request" : "Provider is not available"}</Message>
      <DebugData />
    </Error>
  </Response>
</Autodiscover>
`;
}

/** Het adres uit de vraag van Outlook, en of er om de instellingen voor mail wordt gevraagd. */
export function leesOutlook(vraag: string): { adres: string; mail: boolean } | null {
  const veld = (naam: string) => new RegExp(`<(?:[\\w.-]{1,40}:)?${naam}(?:\\s[^<>]{0,200})?>([^<>]{1,400})</`, "i").exec(vraag)?.[1].trim();
  const adres = (veld("EMailAddress") ?? "").replace(/&amp;/g, "&");
  if (!/^[^\s@<>"]{1,64}@[^\s@<>"]{1,253}$/.test(adres)) return null;
  const antwoord = veld("AcceptableResponseSchema");
  return { adres, mail: !antwoord || /\/outlook\/responseschema\//i.test(antwoord) };
}
