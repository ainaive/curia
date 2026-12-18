/**
 * Curia's relational model. Enum-like columns are plain text typed with the
 * unions from src/domain/model.ts: adding a status later is a code change,
 * not an ALTER TYPE migration.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import type {
  DecisionOutcome,
  ExternalRef,
  Impact,
  PlatformModule,
  Priority,
  ReleaseStatus,
  RequirementType,
  Status,
  Urgency,
} from "@/domain/model";
import type { ImportField, ImportMappingInput, RowInput } from "@/domain/import";
import { user } from "./auth-schema";

export * from "./auth-schema";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();
const userRef = (name: string) => text(name).references(() => user.id, { onDelete: "set null" });

// ---------------------------------------------------------------------------
// Communities and product lines

/** An admin-maintained product line; every community belongs to exactly one. */
export const productLine = pgTable("product_line", {
  id: id(),
  name: text("name").notNull().unique(),
  createdAt: createdAt(),
});

/**
 * A community that raises requirements (提出社区), e.g. openEuler. Its product
 * line is the one every requirement it raises belongs to. Keep the 0005
 * physical names and a default for old writers during rollout (ADR 0025).
 */
export const community = pgTable(
  "requesting_team",
  {
    id: id(),
    name: text("name").notNull().unique(),
    productLineId: text("product_line_id")
      .default(sql`public.curia_default_product_line()`)
      .notNull()
      .references(() => productLine.id),
    archived: boolean("archived").default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("requesting_team_product_line_idx").on(t.productLineId)],
);

/** Alternative spellings of a community, used to match imported rows. */
export const communityAlias = pgTable(
  "requesting_team_alias",
  {
    id: id(),
    communityId: text("team_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
    /** Case/width-normalised alias; unique so two spellings cannot target different communities. */
    aliasKey: text("alias_key").notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [index("requesting_team_alias_team_idx").on(t.communityId)],
);

export const communityMember = pgTable(
  "team_member",
  {
    communityId: text("team_id")
      .notNull()
      .references(() => community.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    isLiaison: boolean("is_liaison").default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.communityId, t.userId] }),
    index("team_member_user_idx").on(t.userId),
  ],
);

/** A team that builds AtomGit (开发团队), with the repo its issues go to. */
export const devTeam = pgTable("dev_team", {
  id: id(),
  name: text("name").notNull().unique(),
  repoOwner: text("repo_owner").notNull(),
  repoName: text("repo_name").notNull(),
  /** Person-weeks this team can take on per release. */
  capacityPerRelease: doublePrecision("capacity_per_release").default(10).notNull(),
  archived: boolean("archived").default(false).notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Releases

export const release = pgTable("release", {
  id: id(),
  /** Version label, also used as the AtomGit milestone title, e.g. "v3.8". */
  name: text("name").notNull().unique(),
  releaseDate: date("release_date", { mode: "string" }).notNull(),
  status: text("status").$type<ReleaseStatus>().default("planning").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** AtomGit milestones are per repo, so a release maps to one milestone per repo. */
export const releaseMilestone = pgTable(
  "release_milestone",
  {
    releaseId: text("release_id")
      .notNull()
      .references(() => release.id, { onDelete: "cascade" }),
    /** "owner/repo" */
    repo: text("repo").notNull(),
    milestoneNumber: integer("milestone_number").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.releaseId, t.repo] })],
);

// ---------------------------------------------------------------------------
// Requirements

export const requirement = pgTable(
  "requirement",
  {
    id: id(),
    /** Sequence behind the public code (CUR-0042). */
    seq: integer("seq").generatedAlwaysAsIdentity().notNull().unique(),
    title: text("title").notNull(),
    descriptionMd: text("description_md").default("").notNull(),
    type: text("type").$type<RequirementType>().notNull(),
    modules: text("modules").array().$type<PlatformModule[]>().default([]).notNull(),
    value: integer("value").notNull(),
    impact: text("impact").$type<Impact>().notNull(),
    urgency: text("urgency").$type<Urgency>().notNull(),
    urgencyReason: text("urgency_reason"),
    suggestedScore: doublePrecision("suggested_score").notNull(),
    suggestedPriority: text("suggested_priority").$type<Priority>().notNull(),
    confirmedPriority: text("confirmed_priority").$type<Priority>(),
    status: text("status").$type<Status>().default("draft").notNull(),
    submitterId: text("submitter_id")
      .notNull()
      .references(() => user.id),
    /** Original requester's name when a liaison imported the row on their behalf. */
    onBehalfOf: text("on_behalf_of"),
    /** The community that raised it; its product line follows from this. */
    communityId: text("team_id")
      .notNull()
      .references(() => community.id),
    /** Retained for 0005 clients only. Current reads always join through community. */
    legacyProductLineId: text("product_line_id").references(() => productLine.id, {
      onDelete: "set null",
    }),
    expectedDate: date("expected_date", { mode: "string" }),
    releaseId: text("release_id").references(() => release.id, { onDelete: "set null" }),
    /** References from the source system, kept for imported requirements. */
    externalRefs: jsonb("external_refs").$type<ExternalRef[]>().default([]).notNull(),
    appealUsed: boolean("appeal_used").default(false).notNull(),
    duplicateOfId: text("duplicate_of_id"),
    deferredUntil: date("deferred_until", { mode: "string" }),
    plusOneCount: integer("plus_one_count").default(0).notNull(),
    /** Optional hub issue in ATOMGIT_PARENT_REPO ("owner/repo"). */
    parentIssueRepo: text("parent_issue_repo"),
    parentIssueNumber: integer("parent_issue_number"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("requirement_status_idx").on(t.status),
    index("requirement_team_idx").on(t.communityId),
    index("requirement_product_line_idx").on(t.legacyProductLineId),
    index("requirement_submitter_idx").on(t.submitterId),
    index("requirement_release_idx").on(t.releaseId),
  ],
);

/** Append-only history: every status change, edit and sync milestone. */
export const requirementEvent = pgTable(
  "requirement_event",
  {
    id: id(),
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    /** Null for system actions (cron, AtomGit sync). */
    actorId: userRef("actor_id"),
    action: text("action").notNull(),
    fromStatus: text("from_status").$type<Status>(),
    toStatus: text("to_status").$type<Status>(),
    reason: text("reason"),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("requirement_event_req_idx").on(t.requirementId, t.createdAt)],
);

export const decision = pgTable(
  "decision",
  {
    id: id(),
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    outcome: text("outcome").$type<DecisionOutcome>().notNull(),
    reason: text("reason").notNull(),
    confirmedPriority: text("confirmed_priority").$type<Priority>(),
    conditions: text("conditions"),
    infoRequest: text("info_request"),
    /** Free-text meeting reference until the live meeting mode lands, e.g. "第 23 次例会". */
    meetingLabel: text("meeting_label"),
    decidedById: userRef("decided_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("decision_req_idx").on(t.requirementId)],
);

export const comment = pgTable(
  "comment",
  {
    id: id(),
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    authorId: userRef("author_id"),
    bodyMd: text("body_md").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("comment_req_idx").on(t.requirementId)],
);

export const plusOne = pgTable(
  "plus_one",
  {
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.requirementId, t.userId] })],
);

export const watcher = pgTable(
  "watcher",
  {
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.requirementId, t.userId] })],
);

export const relatedRequirement = pgTable(
  "related_requirement",
  {
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    relatedId: text("related_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.requirementId, t.relatedId] })],
);

export const attachment = pgTable(
  "attachment",
  {
    id: id(),
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    pathname: text("pathname").notNull(),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    contentType: text("content_type"),
    uploadedById: userRef("uploaded_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("attachment_req_idx").on(t.requirementId)],
);

/** One dev team's share of a scheduled requirement, and its AtomGit child issue. */
export const allocation = pgTable(
  "allocation",
  {
    id: id(),
    requirementId: text("requirement_id")
      .notNull()
      .references(() => requirement.id, { onDelete: "cascade" }),
    devTeamId: text("dev_team_id")
      .notNull()
      .references(() => devTeam.id),
    isPrimary: boolean("is_primary").default(false).notNull(),
    /**
     * False once the team is removed from the plan (unscheduled or dropped on
     * reschedule). The row is kept so the sync can close its issue and the
     * history still shows it.
     */
    active: boolean("active").default(true).notNull(),
    /** Person-weeks. */
    effort: doublePrecision("effort").notNull(),
    issueRepo: text("issue_repo"),
    issueNumber: integer("issue_number"),
    issueUrl: text("issue_url"),
    /** "pending" until the issue exists on AtomGit, then its open/closed state. */
    issueState: text("issue_state")
      .$type<"pending" | "open" | "closed">()
      .default("pending")
      .notNull(),
    issueAssignee: text("issue_assignee"),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("allocation_req_team_uq").on(t.requirementId, t.devTeamId),
    index("allocation_issue_idx").on(t.issueRepo, t.issueNumber),
  ],
);

// ---------------------------------------------------------------------------
// Excel import

export type { ImportField } from "@/domain/import";
export type ImportMapping = ImportMappingInput;
export type ImportRow = RowInput;

export const importJob = pgTable("import_job", {
  id: id(),
  communityId: text("team_id")
    .notNull()
    .references(() => community.id),
  createdById: userRef("created_by_id"),
  fileName: text("file_name").notNull(),
  blobUrl: text("blob_url"),
  sheetName: text("sheet_name").notNull(),
  header: jsonb("header").$type<string[]>().notNull(),
  mapping: jsonb("mapping").$type<ImportMapping>().notNull(),
  rows: jsonb("rows").$type<ImportRow[]>().notNull(),
  status: text("status").$type<"mapping" | "review" | "done">().default("mapping").notNull(),
  result: jsonb("result").$type<{
    imported: number;
    skipped: number;
    plusOnes: number;
    byStatus?: Partial<Record<Status, number>>;
  }>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const mappingTemplate = pgTable("mapping_template", {
  communityId: text("team_id")
    .primaryKey()
    .references(() => community.id, { onDelete: "cascade" }),
  /** Header text → field, so a template survives reordered columns. */
  headers: jsonb("headers").$type<Record<string, ImportField>>().notNull(),
  values: jsonb("values").$type<ImportMapping["values"]>().notNull(),
  updatedById: userRef("updated_by_id"),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Background work and notifications

/** Outbox of retryable side effects (AtomGit calls, emails). */
export const job = pgTable(
  "job",
  {
    id: id(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** One row per key: enqueueing it again re-arms the job instead of adding a row. */
    dedupeKey: text("dedupe_key").unique(),
    status: text("status")
      .$type<"pending" | "running" | "done" | "failed">()
      .default("pending")
      .notNull(),
    attempts: integer("attempts").default(0).notNull(),
    /** Enqueued again while running: run once more when this run ends. */
    rerun: boolean("rerun").default(false).notNull(),
    runAfter: timestamp("run_after", { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    /** Fresh for every claim: only the run holding it may record the outcome. */
    claimToken: text("claim_token"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("job_ready_idx").on(t.status, t.runAfter)],
);

export const webhookDelivery = pgTable("webhook_delivery", {
  id: id(),
  repo: text("repo"),
  event: text("event"),
  issueNumber: integer("issue_number"),
  payload: jsonb("payload").$type<unknown>(),
  error: text("error"),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Per-repo watermark for the reconcile cron (`updated_after`). */
export const syncState = pgTable("sync_state", {
  repo: text("repo").primaryKey(),
  /** Watermark: issues updated after this have not been read yet. Null until a run succeeds. */
  lastReconciledAt: timestamp("last_reconciled_at", { withTimezone: true }),
  /** When a run last started on this repo, successful or not; reconcile goes oldest first. */
  lastAttemptedAt: timestamp("last_attempted_at", { withTimezone: true }),
});

export const notification = pgTable(
  "notification",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    requirementId: text("requirement_id").references(() => requirement.id, {
      onDelete: "cascade",
    }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notification_user_idx").on(t.userId, t.readAt)],
);
