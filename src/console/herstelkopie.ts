/** Na elke wijziging in de kluis: de herstelkopie in de opslag en de instellingen van de draaiende cloud bijwerken. */
import { pushAdminConfig, saveAdminCopy } from "../cluster/admin.js";
import { saveDienstCopy } from "./aanbieder.js";
import { DIENST_URL } from "./extras.js";
import { bewaarKluis } from "./herstelsleutel.js";
import type { AdminConfig } from "./vault.js";

/** Loopt op de achtergrond; lukt het nu niet, dan de volgende keer. */
export function werkBij(c: AdminConfig) {
  if (c.console.done) {
    void saveAdminCopy(c).catch(() => {});
    void bewaarKluis(c).catch(() => {});
    void pushAdminConfig(c, DIENST_URL()).catch(() => {});
  } else if (c.console.alleenDienst) {
    // Zonder eigen cloud: de herstelkopie in de back-upbucket van de Dienst (zodra die er is).
    void saveDienstCopy(c).catch(() => {});
  }
}
