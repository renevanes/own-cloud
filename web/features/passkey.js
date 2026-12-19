// Passkeys (WebAuthn): inloggen met de vingerafdruk, het gezicht of de pincode van je telefoon of computer.
const b64u = (buf) => { let s = ""; for (const n of new Uint8Array(buf)) s += String.fromCharCode(n); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// Een IP-adres kan geen passkey dragen (WebAuthn wil een domeinnaam), dus dan geen knop.
export const passkeySupported = () => typeof window.PublicKeyCredential === "function" && !!navigator.credentials?.get && window.isSecureContext && !/^[\d.]+$|:/.test(location.hostname);

function friendly(err) {
  if (err?.name === "NotAllowedError") return new Error("Geannuleerd of niet gelukt. Probeer het opnieuw.");
  if (err?.name === "InvalidStateError") return new Error("Deze passkey staat al bij je cloud.");
  if (err?.name === "SecurityError") return new Error("Passkeys werken alleen op het gewone adres van je cloud (met https).");
  if (err?.name === "NotSupportedError") return new Error("Dit apparaat ondersteunt geen passkeys. Log in met je wachtwoord.");
  return err;
}

/** Inloggen: geeft { token } terug, of gooit een fout met een gewone uitleg. */
export async function loginWithPasskey() {
  const opts = await fetch("/api/login/passkey/options", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((r) => r.json());
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: { challenge: bytes(opts.challenge), rpId: opts.rpId, timeout: opts.timeout, userVerification: opts.userVerification } });
  } catch (err) { throw friendly(err); }
  const r = cred.response;
  const res = await fetch("/api/login/passkey", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    challenge: opts.challenge, id: cred.id, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData),
    signature: b64u(r.signature), ...(r.userHandle ? { userHandle: b64u(r.userHandle) } : {}),
  }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Inloggen met je passkey lukte niet");
  return data;
}

/** Toevoegen na je wachtwoord (en tweede stap). */
export async function addPasskey(api, { password, code, label }) {
  const o = await api("/api/security/passkeys/options", { method: "POST", body: { password, ...(code ? { code } : {}) } });
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      challenge: bytes(o.challenge), rp: o.rp, user: { ...o.user, id: bytes(o.user.id) }, pubKeyCredParams: o.pubKeyCredParams,
      authenticatorSelection: o.authenticatorSelection, timeout: o.timeout, attestation: o.attestation,
      excludeCredentials: o.excludeCredentials.map((c) => ({ ...c, id: bytes(c.id) })),
    } });
  } catch (err) { throw friendly(err); }
  const r = cred.response;
  if (typeof r.getPublicKey !== "function" || !r.getPublicKey()) throw new Error("Deze browser is te oud voor passkeys. Werk hem bij en probeer het opnieuw.");
  return api("/api/security/passkeys", { method: "POST", body: {
    challenge: o.challenge, id: cred.id, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.getAuthenticatorData()),
    publicKey: b64u(r.getPublicKey()), alg: r.getPublicKeyAlgorithm(), ...(label ? { label } : {}),
  } });
}
