# Bouwen op Eigen Cloud

*English below.*

Er zijn drie manieren om iets te maken dat met iemands Eigen Cloud werkt. Kies de lichtste die past.

| Je wilt | Gebruik | Waar draait jouw code |
| --- | --- | --- |
| Een extra scherm in de cloud | Een **app** (één HTML-bestand) | In een afgesloten venster bij de gebruiker |
| Een eigen programma of site dat bij gegevens kan | Een **sleutel** en het koppelvlak `/api/v1` | Bij jou |
| Iets doen zodra er iets verandert | Een **seintje** (webhook) | Bij jou |

Code van een ander draait nooit op de server van de cloud, en er is geen recht om mail naar buiten te sturen: een programma kan een concept
klaarzetten, de gebruiker verstuurt het.

## Een app in vijf minuten

Zet dit in `hallo.html`:

```html
<!doctype html>
<script type="application/json" id="eigen-cloud">
{
  "id": "nl.jouwnaam.hallo",
  "name": { "nl": "Hallo", "en": "Hello" },
  "version": "1.0.0",
  "description": { "nl": "Telt je open taken.", "en": "Counts your open tasks." },
  "author": "Jouw naam",
  "rights": ["tasks:read"]
}
</script>
<p id="uit">…</p>
<script>
  cloud.api("/tasks").then((r) => { document.getElementById("uit").textContent = r.items.length; });
</script>
```

1. Controleer het bestand: `npm run app -- hallo.html` (in een kopie van deze repository).
2. Ga in je cloud naar Instellingen, Koppelen en uitbreiden, Apps van anderen. Kies *Van een adres of bestand*.
3. Je ziet wat de app wil. Zeg ja en open hem.

Zet je het bestand op een eigen `https://`-adres, dan kan iedereen het daarvandaan toevoegen en vindt de cloud daar ook je volgende versie.
Drie voorbeelden om van te leren staan in [`apps/`](apps): `weekblad.html` (lezen), `lijst-plakken.html` (schrijven) en
`weer.html` (gegevens van buiten, met eigen opslag).

De eigenaar van een cloud bepaalt wat anderen mogen toevoegen: niets, alleen uit de lijst (zo staat het vanzelf) of ook van een eigen adres.
Een app in de lijst van Eigen Cloud zelf krijgen? Zet hem met een pull request in `apps/`.

De naslag hieronder is in het Engels: het manifest, `cloud`, sleutels en seintjes.

---

# Building on Eigen Cloud

Three ways to make something that works with someone's cloud. Pick the lightest one that fits.

| You want | Use | Where your code runs |
| --- | --- | --- |
| An extra screen in the cloud | An **app** (one HTML file) | In a sealed window on the user's device |
| Your own program or site that reaches data | A **key** and the API at `/api/v1` | With you |
| To act as soon as something changes | A **webhook** | With you |

Third-party code never runs on the cloud's server. There is no right to send mail: a program can prepare a draft, the user sends it.

## Apps

An app is one HTML file of at most 1 MB with everything in it. The example above is complete. Check yours with
`npm run app -- file.html`; it prints what the cloud will read and warns about things that won't work.

### Manifest

A JSON object in `<script type="application/json" id="eigen-cloud">`.

| Field | |
| --- | --- |
| `id` | Your own name backwards, such as `nl.example.weather`. Never changes. `eu.eigencloud.` is reserved. |
| `name`, `description` | Text, or `{ "nl": "…", "en": "…" }`. At most 40 and 300 characters. |
| `version` | `1.0.0`, three numbers. |
| `author`, `site` | Who made it; `site` is optional and starts with `https://`. |
| `stage` | `stable` (default) or `trial`. |
| `rights` | What it wants to reach. The user can refuse each one, so handle an error with `status` 403. |
| `hosts` | At most 5 host names it can send to. Without `https://`, no `*`. |
| `secrets` | At most 5 keys the user fills in: `{ "id": "api_key", "name": "Key", "host": "api.example.com", "help": "Where to find it" }`. |

Rights: `calendar:read` `calendar:write` `tasks:read` `tasks:write` `notes:read` `notes:write` `contacts:read` `contacts:write` `files:read`
`files:write` `photos:read` `mail:read` `mail:draft` `notify:send`.

### What you get: `cloud`

```js
await cloud.api("/tasks", { method: "POST", body: { title: "Milk" } }); // the API below, with the rights the user gave
await cloud.api("/files", { method: "POST", body: file });              // a File or Blob uploads; downloads come back as a Blob
await cloud.fetch("https://api.example.com/v1/x", {                     // only to your hosts, sent by the cloud, text body
  headers: { Authorization: "Bearer {{secret:api_key}}" },              // the cloud fills this in; your code never sees the key
});                                                                     // { ok, status, headers, json(), text(), blob(), arrayBuffer() }
await cloud.storage.set("town", { name: "Utrecht" });                   // also get, remove, keys; 64 KB a value, 1 MB in all
await cloud.info();                                                     // { name, language, rights, version, timeZone }
cloud.close();
```

Errors are ordinary `Error`s with a readable `message` and a `status`. Use the colours of the cloud so light and dark both work:
`--cloud-background`, `--cloud-text`, `--cloud-muted`, `--cloud-line`, `--cloud-accent`, `--cloud-accent-text`, `--cloud-card`.
Most people use a phone: design for 360 pixels wide first.

### What doesn't work, on purpose

The window has no origin of its own. No network, no scripts, styles or pictures from elsewhere, no cookies or browser storage, no pop-ups,
no access to the page around it. Nothing runs while the window is closed.

### New versions

Raise `version` and put the file at the same address. The user sees what is new and approves it before anything changes. Storage stays. A key
stays too, unless it would go to a different host.

### How far the protection goes

The server checks every request against the rights the user gave, whatever the window sends. What an app may read *and* may send to its
hosts, it can send there: that is why both are shown before the user says yes. An app that tries to go to another
address is closed. Two gaps remain in browsers that do not support `Connection-Allowlist`: they may look up the name of that address first, and
WebRTC, which is switched off inside the window, cannot be ruled out completely. So only add an app with access to private data if you trust its maker.

## The API

The user makes a key at Settings, Connect and extend, Keys, and chooses its rights and end date. Send it as `Authorization: Bearer ec_…`.

```sh
curl -H "Authorization: Bearer $KEY" https://cloud.example.com/api/v1/tasks
```

Every cloud describes its own API: open `/api/v1` to read it, or load `/api/v1/openapi.json` (OpenAPI 3.1) into your tools. Lists come as
`{ "items": […], "next_cursor": … }`. Error `429` means wait for `Retry-After` seconds. Fields can be added; existing ones keep their meaning within
`v1`.

Clients, hours and invoices need the right `work:read` or `work:write`, and only answer when the user has Work switched on. A program can write hours
and prepare a draft invoice; making it final and sending it stays with the user. Apps in a window can't ask for these rights yet.

With `team:read` a program sees who is away (`/absences`, never why) and the announcements (`/announcements`), as long as the user has Team switched on.

## Webhooks

The user adds one at Settings, Connect and extend, Signals, or your program does with the right `webhooks:write` at `POST /api/v1/webhooks`.
A message only says *what* changed, never the contents; fetch those with your key. They are signed following
[Standard Webhooks](https://www.standardwebhooks.com): `webhook-id`, `webhook-timestamp` and `webhook-signature`, with a `whsec_…` secret.
Check the signature with one of their libraries, answer with a 2xx status within 15 seconds, and use `webhook-id` to skip a repeat.
