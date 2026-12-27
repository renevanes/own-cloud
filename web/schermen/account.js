/** Je eigen account en wachtwoord. */
import { $, api, fmtBytes, msg } from "./basis.js";
import { isOwner } from "./inloggen.js";

export function initAccount() {
  $("#pwForm").onsubmit = async (e) => {
    e.preventDefault();
    const next = e.target.elements.next.value;
    try {
      await api("/api/settings/password", { method: "POST", body: { current: e.target.elements.current.value, next, code: e.target.elements.code.value } });
      e.target.reset(); msg($("#pwMsg"), "Wachtwoord gewijzigd.", true);
      window.EigenPhone?.passwordChanged?.(next, isOwner()); // app en Wachtwoorden in Beheer houden het bij
    }
    catch (err) { msg($("#pwMsg"), err.message, false); }
  };
  $("#nameForm").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/account", { method: "PUT", body: { name: e.target.elements.name.value } }); msg($("#nameMsg"), "Opgeslagen.", true); loadAccount(); }
    catch (err) { msg($("#nameMsg"), err.message, false); }
  };
}

export async function loadAccount() {
  const a = await api("/api/account").catch(() => null);
  if (!a) return;
  $("#accountWho").textContent = `${a.address}${a.owner ? " · eigenaar van deze cloud" : ""} · in gebruik: ${fmtBytes(a.storage.total)}${a.limit ? ` van ${fmtBytes(a.limit)}` : ""}`;
  if (document.activeElement !== $("#nameForm").elements.name) $("#nameForm").elements.name.value = a.name;
}
