/** Gebruikers, voor de eigenaar. */
import { oneOpen, phoneScreen } from "../features/fold.js";
import { melding } from "../features/melding.js";
import { $, $$, api, esc, fmtBytes, msg } from "./basis.js";
import { features } from "./onderdelen.js";

const USER_STATUS = { invited: "uitgenodigd", disabled: "uitgeschakeld" };
let usersData = null;

export function initUsers() {
  const f = $("#userForm");
  const how = () => f.elements.how.value;
  const applyHow = () => {
    $$("[data-how]", f).forEach((el) => (el.hidden = el.dataset.how !== how()));
    f.elements.password.required = how() === "password";
  };
  $("#userHow").onchange = applyHow;
  applyHow();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.elements.name.value.trim(), localpart: f.elements.localpart.value.trim().toLowerCase() };
    if (how() === "password") body.password = f.elements.password.value; else body.invite = true;
    Object.assign(body, features.bijnieuw.keuzes());
    try {
      const r = await api("/api/users", { method: "POST", body });
      f.reset(); applyHow(); features.bijnieuw.klaar();
      msg($("#userMsg"), `${r.user.name} is toegevoegd: ${r.user.address}.`, true);
      showInviteLink(r.user, r.inviteUrl);
      loadUsers();
    } catch (err) { msg($("#userMsg"), err.message, false); }
  };
  $("#userList").onclick = async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const u = usersData.users.find((x) => x.id === Number(b.dataset.id));
    if (!u) return;
    try {
      if (b.dataset.act === "invite") {
        if (u.status === "active" && !confirm(`Nieuwe uitnodigingslink voor ${u.name}?\n\nHet huidige wachtwoord werkt dan niet meer en ${u.name} wordt overal uitgelogd. Met de link kiest ${u.name} een nieuw wachtwoord.`)) return;
        const r = await api(`/api/users/${u.id}/reset`, { method: "POST", body: {} });
        showInviteLink(u, r.inviteUrl);
      } else if (b.dataset.act === "password") {
        const pw = prompt(`Nieuw wachtwoord voor ${u.name} (minstens 10 tekens).\n\n${u.name} wordt overal uitgelogd en logt daarna in met dit wachtwoord.`);
        if (!pw) return;
        await api(`/api/users/${u.id}/reset`, { method: "POST", body: { password: pw } });
        alert(`Het wachtwoord van ${u.name} is gewijzigd. Geef het persoonlijk door.`);
      } else if (b.dataset.act === "disable") {
        if (!confirm(`${u.name} uitschakelen?\n\n${u.name} kan niet meer inloggen en mail naar ${u.address} wordt geweigerd. Alle gegevens blijven bewaard; je kunt dit later weer aanzetten. Wat er nog op een telefoon of computer staat, wis je bij Ieders toestellen.`)) return;
        await api(`/api/users/${u.id}`, { method: "PATCH", body: { disabled: true } });
      } else if (b.dataset.act === "enable") {
        await api(`/api/users/${u.id}`, { method: "PATCH", body: { disabled: false } });
      } else if (b.dataset.act === "quota") return features.resources.quota(u, usersData.defaultLimit, loadUsers);
      else if (b.dataset.act === "rol") return features.rechten.open(u.id, loadUsers);
      else if (b.dataset.act === "vertrek") return await features.vertrek.vraag(u, loadUsers);
      else if (b.dataset.act === "remove") return removeUser(u);
      loadUsers();
    } catch (err) { melding(err.message); }
  };
}

function showInviteLink(u, url) {
  $("#inviteBox").hidden = !url;
  if (!url) return;
  $("#inviteFor").textContent = `Uitnodiging voor ${u.name}.`;
  $("#inviteLink").value = url;
  $("#inviteBox").scrollIntoView({ block: "nearest" });
}

function removeUser(u) {
  const dlg = $("#removeUserDlg"), f = $("#removeUserForm");
  $("#removeWho").textContent = u.name;
  $("#removeAddr").textContent = u.address;
  $("#removeError").textContent = "";
  f.reset();
  f.onsubmit = async (e) => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    const weg = (toch) => api(`/api/users/${u.id}`, { method: "DELETE", body: { confirm: f.elements.confirm.value, ...(toch ? { toch } : {}) } });
    try {
      await weg(false).catch((err) => { if (err.status !== 409 || !confirm(`${err.message}\n\nWil je toch alles wissen? Dat komt in het logboek van de cloud.`)) throw err; return weg(true); });
      dlg.close();
      loadUsers();
    } catch (err) { $("#removeError").textContent = err.message; }
  };
  dlg.showModal();
}

export async function loadUsers() {
  $("#userVeel").onclick = () => features.mensenveel.open(loadUsers);
  usersData = await api("/api/users").catch((err) => { $("#usersLimit").textContent = err.message; return null; });
  if (!usersData) return;
  const d = usersData;
  $("#userDomain").textContent = "@" + d.domain;
  $("#usersLimit").textContent = d.max ? `${d.count} van ${d.max} gebruikers in je abonnement.` : `${d.count} ${d.count === 1 ? "gebruiker" : "gebruikers"}.`;
  $("#userBlocked").hidden = !d.reason;
  $("#userBlocked").textContent = d.reason ?? "";
  $("#userAdd").disabled = !d.canAdd;
  $("#userList").innerHTML = d.users.map((u) => `
    <li class="${u.status === "disabled" ? "off" : ""}">
      <span class="who"><b>${esc(u.name)}</b>${u.owner ? `<span class="pill">eigenaar</span>` : ""}${features.toegang.pil(u)}${USER_STATUS[u.status] ? `<span class="pill warn">${USER_STATUS[u.status]}</span>` : ""}<small>${esc(u.address)}</small></span>
      ${phoneScreen() ? `<details class="acts-more"><summary>${u.owner ? "Bekijken" : "Wijzigen"}</summary>` : ""}<span class="acts">${u.owner ? "" : `
        ${u.status === "disabled" ? `<button class="ghost" data-act="enable" data-id="${u.id}">Weer aanzetten</button>` : `
          <button class="ghost" data-act="invite" data-id="${u.id}">${u.status === "invited" ? "Nieuwe link" : "Uitnodigingslink"}</button>
          <button class="ghost" data-act="password" data-id="${u.id}">Wachtwoord instellen</button>
          <button class="ghost" data-act="disable" data-id="${u.id}">Uitschakelen</button>`}
        <button class="ghost" data-act="rol" data-id="${u.id}">Rol en rechten</button>
        <button class="ghost" data-act="quota" data-id="${u.id}">Opslag instellen</button>
        <button class="ghost" data-act="vertrek" data-id="${u.id}">Overdragen en sluiten</button>
        <button class="ghost danger" data-act="remove" data-id="${u.id}">Verwijderen</button>`}</span>
      <span class="meta"><span${u.limit && u.storage.total >= u.limit * .9 ? ' class="warn-text"' : ""}>In gebruik: ${fmtBytes(u.storage.total)}${u.limit ? ` van ${fmtBytes(u.limit)}` : ""}</span><span>mail ${fmtBytes(u.storage.mail)}</span><span>foto's ${fmtBytes(u.storage.photos)}</span><span>bestanden ${fmtBytes(u.storage.files ?? 0)}</span>${u.status === "invited" && u.inviteExpires ? `<span>link geldig tot ${new Date(u.inviteExpires).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })}</span>` : ""}</span>${phoneScreen() ? "</details>" : ""}
    </li>`).join("");
  if (phoneScreen()) oneOpen($$("#userList details"));
  features.bijnieuw.toon(d);
}
