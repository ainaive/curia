import type { Role } from "@/domain/model";
import type { UserActor } from "@/domain/workflow";

/** The parts of the signed-in user that services need (CurrentUser satisfies it). */
export interface ServiceUser {
  id: string;
  name?: string;
  roles: readonly Role[];
  teams: readonly { id: string; isLiaison: boolean }[];
}

export function actorFor(user: ServiceUser): UserActor {
  return {
    kind: "user",
    id: user.id,
    roles: user.roles,
    liaisonCommunityIds: user.teams.filter((t) => t.isLiaison).map((t) => t.id),
  };
}

export function userIsAdmin(user: ServiceUser): boolean {
  return user.roles.includes("admin");
}

export function userIsRat(user: ServiceUser): boolean {
  return user.roles.includes("rat") || user.roles.includes("rat_chair");
}

/** Admins, RAT members and the RAT chair may file a requirement for any team. */
export function userCanFileForAnyCommunity(user: ServiceUser): boolean {
  return userIsAdmin(user) || userIsRat(user);
}

/** Raised for rule violations the user can fix; actions show the message as-is. */
export class ServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServiceError";
  }
}
