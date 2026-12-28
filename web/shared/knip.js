/** Een lange samengestelde naam breekt onder een tegel op een logische plek af: Stam-gegevens, Wachtwoord-kluis, Boodschap-pen. */
export const knip = (naam) => (naam.length < 12 ? naam : naam.replace(/^(stam|wachtwoord|vragen|bestands|boekhoud|boodschap)(?=\p{Ll}{3})/iu, "$1\u00ad"));
