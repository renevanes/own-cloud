/**
 * Hoe hoog het scherm is zonder toetsenbord. In de app maakt het toetsenbord de pagina kleiner; reken je dan met innerHeight, dan passen er ineens
 * maar vier regels op een bladzijde en slaat de volgende bladzijde er een paar over. Gebruik dit dus overal waar je uitrekent hoeveel er past.
 */
let breed = innerWidth, hoog = innerHeight;
const typt = () => !!document.activeElement?.matches("input, textarea, select, [contenteditable]");
const meet = () => { if (!typt() || innerWidth !== breed) { breed = innerWidth; hoog = innerHeight; } };
addEventListener("resize", meet);
export const schermHoogte = () => { meet(); return Math.max(hoog, innerHeight); };
