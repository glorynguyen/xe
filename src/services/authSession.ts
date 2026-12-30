/**
 * In-memory fencing generation for one AuthContext sign-in session.
 *
 * UID alone is insufficient: signing out and back in as the same account
 * creates a new session that must not inherit an older worker's authority.
 */
let authSessionGeneration = 0;

export function advanceAuthSessionGeneration(): number {
  authSessionGeneration += 1;
  return authSessionGeneration;
}

export function getAuthSessionGeneration(): number {
  return authSessionGeneration;
}
