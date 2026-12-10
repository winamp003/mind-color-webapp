export function accountGateAllows(identity, gate) {
  if (!identity?.uid) return false;
  if (gate === undefined) return !Object.hasOwn(identity, 'accessVersion');
  return (
    gate?.blocked === false &&
    typeof gate.version === 'string' &&
    gate.version.length > 0 &&
    gate.version === identity.accessVersion &&
    [null, 'student', 'teacher', 'admin'].includes(gate.role) &&
    (Object.hasOwn(identity, 'role') ? identity.role : null) === gate.role &&
    Number.isSafeInteger(gate.minAuthTime) &&
    Number.isSafeInteger(identity.auth_time) &&
    identity.auth_time > gate.minAuthTime
  );
}
