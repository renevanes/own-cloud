/** Een document afdrukken of als pdf bewaren: in de app via Android, op de computer eerst in beeld. */
import { NATIVE } from "./basis.js";

export function drukAf(titel, html) {
  if (NATIVE?.printHtml) return NATIVE.printHtml(titel, html);
  const dlg = document.createElement("dialog"), $ = (s) => dlg.querySelector(s);
  dlg.className = "invoice";
  dlg.innerHTML = `<iframe sandbox="allow-same-origin allow-modals"></iframe><div class="row"><button class="btn primary" id="ip">Afdrukken of opslaan als pdf</button><button class="btn" id="ic">Sluiten</button></div>`;
  document.body.append(dlg);
  $("iframe").title = titel;
  $("iframe").srcdoc = html;
  $("#ip").onclick = () => $("iframe").contentWindow.print();
  $("#ic").onclick = () => { dlg.close(); dlg.remove(); };
  dlg.showModal();
}
