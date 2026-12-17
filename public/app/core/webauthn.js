// Passkey (WebAuthn) helpers.
import { t } from '../../i18n/index.js';

const b2u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const u2b = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export const passkeysSupported = () => !!window.PublicKeyCredential && !!navigator.credentials;
export async function passkeyGet(options) {
  const cred = await navigator.credentials.get({ publicKey: { ...options, challenge: u2b(options.challenge), allowCredentials: (options.allowCredentials || []).map((c) => ({ ...c, id: u2b(c.id) })) } });
  const r = cred.response;
  return { id: cred.id, rawId: b2u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment, clientExtensionResults: cred.getClientExtensionResults(),
    response: { clientDataJSON: b2u(r.clientDataJSON), authenticatorData: b2u(r.authenticatorData), signature: b2u(r.signature), userHandle: r.userHandle ? b2u(r.userHandle) : undefined } };
}
export async function passkeyCreate(options) {
  const cred = await navigator.credentials.create({ publicKey: { ...options, challenge: u2b(options.challenge), user: { ...options.user, id: u2b(options.user.id) }, excludeCredentials: (options.excludeCredentials || []).map((c) => ({ ...c, id: u2b(c.id) })) } });
  const r = cred.response;
  return { id: cred.id, rawId: b2u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment, clientExtensionResults: cred.getClientExtensionResults(),
    response: { clientDataJSON: b2u(r.clientDataJSON), attestationObject: b2u(r.attestationObject), transports: r.getTransports ? r.getTransports() : [] } };
}
export const passkeyErr = (e) => (e?.name === 'NotAllowedError' ? t('passkey.cancelled') : e?.name === 'InvalidStateError' ? t('passkey.exists') : e?.message || t('passkey.failed'));
