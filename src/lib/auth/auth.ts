import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { genericOAuth } from "better-auth/plugins";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import type { Role } from "@/domain/model";
import { allowAnyAtomgitUser, atomgitConfig, bootstrapAdminLogins, siteUrl } from "@/lib/config";
import { isActiveMembership, toCuriaProfile, type AtomgitUser } from "./atomgit-profile";

export const ATOMGIT_PROVIDER = "atomgit";

/** Grants admin to CURIA_ADMIN_LOGINS on sign-in. Never blocks the sign-in itself. */
async function ensureBootstrapAdmin(userId: string) {
  const logins = bootstrapAdminLogins();
  if (logins.length === 0) return;
  try {
    await db
      .update(schema.user)
      .set({ roles: sql`array_append(${schema.user.roles}, 'admin')` })
      .where(
        and(
          eq(schema.user.id, userId),
          inArray(sql`lower(${schema.user.login})`, logins),
          sql`not ('admin' = any(${schema.user.roles}))`,
        ),
      );
  } catch (error) {
    console.error("[auth] could not apply CURIA_ADMIN_LOGINS on sign-in", error);
  }
}

const baseURL = siteUrl();

async function fetchJson<T>(
  url: string,
  accessToken: string,
): Promise<{ status: number; body: T | null }> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    cache: "no-store",
  });
  const body = res.ok ? ((await res.json()) as T) : null;
  return { status: res.status, body };
}

export const auth = betterAuth({
  baseURL,
  trustedOrigins: [baseURL],
  database: drizzleAdapter(db, { provider: "pg", schema }),
  user: {
    additionalFields: {
      // `input: true` is what lets mapProfileToUser (below) write these on
      // sign-in. It is safe only because every endpoint through which a user
      // could set them directly is disabled in `disabledPaths`.
      login: { type: "string", required: false, input: true },
      atomgitId: { type: "string", required: false, input: true },
      // Server-owned: granted by admins or the bootstrap hook, never by input.
      roles: { type: "string[]", required: false, input: false, defaultValue: [] },
    },
  },
  // AtomGit OAuth is the only way in. Close every password/profile endpoint so
  // users cannot create accounts or edit login/atomgitId themselves.
  disabledPaths: [
    "/sign-up/email",
    "/sign-in/email",
    "/update-user",
    "/change-email",
    "/change-password",
    "/set-password",
    "/delete-user",
    "/request-password-reset",
    "/reset-password",
  ],
  databaseHooks: {
    user: {
      create: {
        // Bootstrap admins by AtomGit login: the first deployment has no admin
        // UI to grant the role from.
        before: async (user) => {
          const login = String((user as { login?: unknown }).login ?? "").toLowerCase();
          const roles: Role[] = bootstrapAdminLogins().includes(login) ? ["admin"] : [];
          return { data: { ...user, roles } };
        },
      },
    },
    session: {
      create: {
        // Also on every sign-in: a login added to CURIA_ADMIN_LOGINS after the
        // person's first sign-in still becomes admin. Never removes the role.
        after: async (session) => {
          await ensureBootstrapAdmin(session.userId);
        },
      },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 14,
    updateAge: 60 * 60 * 24,
  },
  plugins: [
    genericOAuth({
      config: [
        {
          providerId: ATOMGIT_PROVIDER,
          name: "AtomGit",
          clientId: atomgitConfig.clientId,
          clientSecret: atomgitConfig.clientSecret,
          authorizationUrl: `${atomgitConfig.webUrl}/oauth/authorize`,
          tokenUrl: `${atomgitConfig.webUrl}/oauth/token`,
          // GitCode documents no PKCE support; sending a verifier it doesn't
          // understand risks a rejected token exchange. Revisit after the spike.
          pkce: false,
          authentication: "post",
          // Refresh name and avatar from AtomGit on every sign-in.
          overrideUserInfo: true,
          getUserInfo: async (tokens) => {
            const accessToken = tokens.accessToken;
            if (!accessToken) return null;
            const me = await fetchJson<AtomgitUser>(`${atomgitConfig.apiUrl}/user`, accessToken);
            if (!me.body?.login) return null;

            // Internal tool: only members of the configured AtomGit org get in.
            const org = atomgitConfig.org;
            if (!org && process.env.NODE_ENV === "production" && !allowAnyAtomgitUser()) {
              // Fail closed: a missing ATOMGIT_ORG must not open Curia to
              // every AtomGit user on the internet.
              console.error("[auth] ATOMGIT_ORG is not set; refusing sign-in");
              return null;
            }
            if (org) {
              const membership = await fetchJson<Record<string, unknown>>(
                `${atomgitConfig.apiUrl}/user/memberships/orgs/${encodeURIComponent(org)}`,
                accessToken,
              );
              if (!isActiveMembership(membership.body)) return null;
            }

            const profile = toCuriaProfile(me.body);
            return { ...profile, image: profile.image ?? undefined, atomgitId: profile.id };
          },
          mapProfileToUser: (profile) => ({
            name: String(profile.name ?? profile.login ?? ""),
            email: String(profile.email ?? ""),
            image: typeof profile.image === "string" ? profile.image : undefined,
            login: String(profile.login ?? ""),
            atomgitId: String(profile.atomgitId ?? profile.id ?? ""),
          }),
        },
      ],
    }),
    // Must stay last: lets server actions set auth cookies.
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
