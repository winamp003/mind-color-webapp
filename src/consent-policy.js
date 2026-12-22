// Shared between browser and server. Only the class-independent choices live here.
// Individual sharing, assessment submission and source-specific consent stay separate.
export const CONSENT_VERSION = 1;
export const CHOICES = ['service', 'teacher', 'text', 'photo', 'research', 'learning'];
export function emptyConsent() {
  return Object.fromEntries(CHOICES.map(key => [key, false]));
}
const KST = 9 * 3600000;
export function consentTerm(ms = Date.now()) {
  const local = new Date(ms + KST);
  const schoolYear = local.getUTCFullYear() - (local.getUTCMonth() < 2 ? 1 : 0);
  return {
    schoolYear,
    starts: Date.UTC(schoolYear, 2, 1) - KST,
    ends: Date.UTC(schoolYear + 1, 2, 1) - KST,
  };
}
export function currentConsent(data, now = Date.now()) {
  const { schoolYear, starts, ends } = consentTerm(now);
  const updated = data?.updatedAt?.toMillis?.();
  return Boolean(
    data?.version === CONSENT_VERSION &&
    data.schoolYear === schoolYear &&
    Number.isSafeInteger(data.revision) &&
    data.revision > 0 &&
    data.expiresAt?.toMillis?.() === ends &&
    starts <= updated &&
    updated <= now &&
    typeof data.eventId === 'string' &&
    data.eventId.length === 36 &&
    data.choices &&
    Object.keys(data.choices).length === CHOICES.length &&
    CHOICES.every(key => typeof data.choices[key] === 'boolean') &&
    (data.choices.service || !CHOICES.some(key => data.choices[key])) &&
    (data.choices.learning
      ? typeof data.learningGrant === 'string' && data.learningGrant.length === 36
      : data.learningGrant === ''),
  );
}
export function isConsentActive(data, scope, now = Date.now()) {
  return (
    CHOICES.includes(scope) &&
    currentConsent(data, now) &&
    data.choices.service &&
    data.choices[scope]
  );
}
export function consentUpdate(previous, choices, eventId, ms = Date.now()) {
  if (
    !choices ||
    Object.keys(choices).length !== CHOICES.length ||
    !CHOICES.every(key => typeof choices[key] === 'boolean')
  )
    throw Error('INVALID_CHOICES');
  const values = choices.service ? { ...choices } : emptyConsent();
  return {
    version: CONSENT_VERSION,
    schoolYear: consentTerm(ms).schoolYear,
    revision: (previous?.revision ?? 0) + 1,
    eventId,
    choices: values,
    learningGrant: values.learning
      ? isConsentActive(previous, 'learning', ms)
        ? previous.learningGrant
        : eventId
      : '',
  };
}
