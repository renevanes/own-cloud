import { createMailTools } from "./mail.js";
import { createAccountTools } from "./account.js";
import { createContacts } from "./contacts.js";
import { createPhotoTools } from "./photos.js";
import { createOffline } from "./offline.js";
import { createResourceTools } from "./resources.js";
import { createGemak } from "./gemak.js";
import { createLabels } from "./labels.js";
import { createSelectie } from "./selectie.js";
import { createKopie } from "./kopie.js";
import { createPostvakken } from "./postvakken.js";
import { createFouten } from "./fouten.js";
import { createBestanden } from "./bestanden.js";
import { createGezin } from "./gezin.js";
import { createTaken } from "./taken.js";
import { createNotities } from "./notities.js";
import { createVandaag } from "./vandaag.js";
import { createMeldingen } from "./meldingen.js";
import { createAssistent } from "./assistent.js";
import { createVeiligheid } from "./veiligheid.js";
import { createKosten } from "./kosten.js";
import { createSoevereiniteit } from "./soevereiniteit.js";
import { createZoeken } from "./zoeken.js";
export function createFeatures(context) {
  function section(id, label) {
    const root = document.createElement("section"); root.className = "settings-sec"; root.dataset.sec = id; root.hidden = true; document.querySelector("#tab-instellingen").append(root);
    const link = document.createElement("a"); link.href = `#instellingen/${id}`; link.dataset.sec = id; link.textContent = label; document.querySelector("#settingsNav").append(link); return root;
  }
  const postvakken = createPostvakken({ ...context, section, gekozen: context.postvakGekozen });
  context = { ...context, postvakken };
  const kopie = createKopie({ ...context, section });
  const gemak = createGemak({ ...context, section });
  const labels = createLabels({ ...context, reload: context.reloadMail }), selectie = createSelectie({ ...context, labels });
  const mail = createMailTools({ ...context, reload: context.reloadMail, signature: gemak.signature, pickTime: gemak.pickTime, comesBack: gemak.comesBack, labels });
  const account = createAccountTools({ ...context, section }), resources = createResourceTools({ ...context, section });
  const contacts = createContacts(context), photos = createPhotoTools(context), offline = createOffline({ ...context, section });
  const veiligheid = createVeiligheid({ ...context, section });
  const fouten = createFouten({ ...context, section }), kosten = createKosten({ ...context, section }), soevereiniteit = createSoevereiniteit({ ...context, section });
  const gezin = createGezin(context), taken = createTaken({ ...context, changed: context.tasksChanged });
  const meldingen = createMeldingen({ ...context, section, message: offline.message });
  const vandaag = createVandaag({ ...context, taken, agenda: { ...context.agenda, verborgen: gezin.hidden } });
  const assistent = createAssistent({ ...context, section, vandaag });
  return { composer: mail.open, postvakken, labels, selectie, vandaag, meldingen, assistent, gemak, gezin, quota: resources.quota, contacts: contacts.load, contact: contacts.open, zoeken: createZoeken(context), photos, bestanden: createBestanden({ ...context, offline: offline.files }), taken, notities: createNotities(context), fouten: fouten.count,
    boot: () => { meldingen.aantal(); return offline.start().catch(() => {}); }, clearOffline: offline.clear,
    settings: (name) => { account.show(name); offline.show(name); resources.show(name); fouten.show(name); gemak.show(name); assistent.settings(name); kopie.show(name); postvakken.show(name); veiligheid.show(name); kosten.show(name); soevereiniteit.show(name); meldingen.settings(name); },
  };
}
