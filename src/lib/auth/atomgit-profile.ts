/**
 * Turns AtomGit's `GET /user` response into a Curia user, and decides whether
 * the account may sign in. Kept free of better-auth and Next imports so it can
 * be unit-tested.
 */

export interface AtomgitUser {
  id: string | number;
  login: string;
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
}

export interface CuriaProfile {
  id: string;
  login: string;
  name: string;
  email: string;
  image: string | null;
  emailVerified: boolean;
}

/**
 * AtomGit accounts may hide their email, but better-auth needs a unique one.
 * Fall back to a non-routable placeholder derived from the immutable user id.
 */
export function toCuriaProfile(user: AtomgitUser): CuriaProfile {
  const login = user.login.trim();
  const email = user.email?.trim();
  return {
    id: String(user.id),
    login,
    name: user.name?.trim() || login,
    email: email || `atomgit-${user.id}@users.noreply.curia`,
    image: user.avatar_url?.trim() || null,
    emailVerified: false,
  };
}

export interface MembershipResponse {
  state?: string;
  active?: boolean;
  role?: string;
}

/** GitCode reports `active: true` (and/or `state: "active"`) for current members. */
export function isActiveMembership(body: MembershipResponse | null | undefined): boolean {
  if (!body) return false;
  if (body.active === false) return false;
  if (body.state && body.state !== "active") return false;
  return body.active === true || body.state === "active" || Boolean(body.role);
}
