/**
 * Hoe je een aanbieder instelt, in stappen met een link, voor het scherm "Mijn clouds" (web/features/clouds.js). De sleutel is de id
 * van de adapter (src/cluster/adapters.ts); test/clouds.test.ts faalt als er een aanbieder bij komt zonder stappen.
 * Knoppen en menu's staan er zoals de aanbieder ze noemt. Nagekeken bij Hetzner, UpCloud, Exoscale, OVHcloud en Azure op 24-12-2026.
 * De laatste stap (de sleutel invullen) zet het scherm er zelf bij.
 */
export const STAPPEN = {
  hetzner: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Hetzner Console", url: "https://console.hetzner.com" },
    { tekst: "Maak een nieuw project, alleen voor je cloud. Je cloud mag daar servers maken en weghalen." },
    { tekst: "Open het project en kies Security, dan API tokens, dan Generate API token." },
    { tekst: "Kies Read & Write en kopieer het token. Je ziet het maar één keer." },
  ],
  scaleway: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Scaleway Console", url: "https://console.scaleway.com" },
    { tekst: "Maak een project, alleen voor je cloud. Het project-ID staat bij Project, Settings." },
    { tekst: "Maak bij IAM een API-sleutel en kies dat project.", naam: "API-sleutels bij Scaleway", url: "https://console.scaleway.com/iam/api-keys" },
    { tekst: "Kopieer de geheime sleutel (Secret key). Je ziet hem maar één keer." },
  ],
  upcloud: [
    { tekst: "Maak een account en stort een bedrag. Een proefaccount stopt vanzelf en dan is alles daar weg.", naam: "UpCloud Hub", url: "https://hub.upcloud.com" },
    { tekst: "Kies Account, API tokens, en dan Add new API token." },
    { tekst: "Laat toegang vanaf alle IP-adressen toe. Een token werkt hooguit een jaar, dus zet de einddatum in je agenda." },
    { tekst: "Kopieer het token. Je ziet het maar één keer." },
  ],
  exoscale: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Exoscale Portal", url: "https://portal.exoscale.com/register" },
    { tekst: "Kies IAM, Roles, en maak een rol die Compute mag gebruiken." },
    { tekst: "Kies IAM, Keys, en maak een sleutel met die rol." },
    { tekst: "Kopieer de sleutel en het geheim. Het geheim zie je maar één keer." },
  ],
  ovh: [
    { tekst: "Maak een account en een Public Cloud-project, alleen voor je cloud. Het project-ID staat bovenaan in het project.", naam: "OVHcloud Public Cloud", url: "https://www.ovhcloud.com/nl/public-cloud/" },
    { tekst: "Maak de sleutels. De juiste rechten staan al ingevuld. Kies een geldigheid zonder einddatum.", naam: "Sleutels maken bij OVHcloud", url: "https://eu.api.ovh.com/createToken/?GET=/cloud/project/*&POST=/cloud/project/*/instance&DELETE=/cloud/project/*/instance/*&GET=/domain/zone/*&POST=/domain/zone/*&DELETE=/domain/zone/*/record/*" },
    { tekst: "Je krijgt drie sleutels: application key, application secret en consumer key. Kopieer ze alle drie." },
  ],
  aws: [
    { tekst: "Maak een account en voeg een betaalmethode toe.", naam: "Amazon Web Services", url: "https://aws.amazon.com/" },
    { tekst: "Maak bij IAM een gebruiker met het beleid AmazonEC2FullAccess. Gebruik nooit de sleutel van je hoofdaccount.", naam: "IAM bij AWS", url: "https://console.aws.amazon.com/iam/" },
    { tekst: "Open die gebruiker, kies Security credentials en dan Create access key." },
    { tekst: "Kopieer de toegangssleutel en de geheime sleutel. De geheime zie je maar één keer." },
  ],
  azure: [
    { tekst: "Maak een account met een abonnement (Subscription).", naam: "Microsoft Azure", url: "https://portal.azure.com" },
    { tekst: "Zoek App registrations en kies New registration. Kopieer de client-ID en de tenant-ID." },
    { tekst: "Kies Certificates & secrets, New client secret, en kopieer de waarde (Value)." },
    { tekst: "Open Subscriptions, je abonnement, Access control (IAM). Geef de app daar de rol Contributor. Kopieer ook het abonnements-ID." },
  ],
  google: [
    { tekst: "Maak een account en een project, alleen voor je cloud, met een betaalmethode.", naam: "Google Cloud", url: "https://console.cloud.google.com" },
    { tekst: "Zet bij APIs & Services de Compute Engine API aan." },
    { tekst: "Maak bij IAM & Admin, Service Accounts een account met de rol Compute Admin." },
    { tekst: "Kies bij dat account Keys, Add key, en dan JSON. Open het bestand en kopieer de hele inhoud." },
  ],
  desec: [
    { tekst: "Maak een gratis account.", naam: "deSEC", url: "https://desec.io" },
    { tekst: "Voeg je domein toe en maak bij Token Management een token." },
  ],
  openprovider: [
    { tekst: "Je domein moet bij Openprovider staan.", naam: "Openprovider", url: "https://www.openprovider.com" },
    { tekst: "Zet bij Account, Contactpersonen, je naam, API de API-toegang aan." },
  ],
};
