/**
 * De apps waarmee Eigen Cloud bij een andere dienst aanklopt. Microsoft en Dropbox laten alleen apps toe die daar zijn aangemeld. Dat hoeft maar één
 * keer: daarna logt iedereen gewoon in (inloggen.ts). Wat je ervoor terugkrijgt is een nummer dat iedereen mag weten; er hoort geen geheim bij.
 *
 * Staat het nummer hieronder bij `vast`, dan heeft elke cloud het meteen. Tot die tijd kan de eigenaar van een cloud het één keer zelf invullen.
 */
import { getSetting, setSetting } from "../db.js";

const APPS = {
  /** Dezelfde app als voor het kopiëren van mail (mail/microsoft.ts). */
  microsoft: { vast: "", env: "MICROSOFT_APP_ID", bewaard: "mailkopie_microsoft_app" },
  dropbox: { vast: "", env: "DROPBOX_APP_KEY", bewaard: "koppeling_app_dropbox" },
};
export type App = keyof typeof APPS;
export const appNummer = (a: App): string => getSetting(APPS[a].bewaard) || process.env[APPS[a].env] || APPS[a].vast;
export const zetAppNummer = (a: App, nummer: string) => { if (nummer && nummer !== appNummer(a)) setSetting(APPS[a].bewaard, nummer); };
