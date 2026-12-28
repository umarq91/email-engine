import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const tsz = (name: string) => timestamp(name, { withTimezone: true });

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const userRole = pgEnum("user_role", ["owner", "member"]);

export const importStatus = pgEnum("import_status", ["processing", "completed", "failed"]);

export const campaignStatus = pgEnum("campaign_status", [
  "draft",
  "ready_for_review",
  "approved",
  "scheduled",
  "sending",
  "paused",
  "completed",
  "cancelled",
]);

/** Lifecycle of one personalised email. `rejected` is the reviewer's "do not send". */
export const messageStatus = pgEnum("message_status", [
  "pending",
  "approved",
  "rejected",
  "queued",
  "sending",
  "sent",
  "failed",
  "skipped",
]);

export const accountProvider = pgEnum("account_provider", ["gmail", "smtp", "test"]);

/** How a Gmail account proves it may send: Google OAuth (Gmail API) or an app password (Gmail SMTP). */
export const accountAuthMethod = pgEnum("account_auth_method", ["oauth", "app_password", "password"]);

export const accountStatus = pgEnum("account_status", [
  "active",
  "reauth_required",
  "rate_limited",
  "disconnected",
  "error",
]);

export const sendingJobStatus = pgEnum("sending_job_status", [
  "queued",
  "active",
  "completed",
  "failed",
  "cancelled",
]);

export const sendOutcome = pgEnum("send_outcome", [
  "sent",
  "simulated",
  "retrying",
  "failed",
  "skipped",
  "requeued",
]);

export const suppressionKind = pgEnum("suppression_kind", ["email", "domain"]);

export const suppressionReason = pgEnum("suppression_reason", [
  "unsubscribed",
  "manual",
  "bounced",
  "complaint",
]);

// ---------------------------------------------------------------------------
// Users & auth
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull().default("member"),
    disabledAt: tsz("disabled_at"),
    lastLoginAt: tsz("last_login_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_key").on(sql`lower(${t.email})`)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** sha256 of the cookie token; the raw token is never stored. */
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: tsz("expires_at").notNull(),
    userAgent: text("user_agent"),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Single-row workspace settings (id is always 1). */
export const appSettings = pgTable(
  "app_settings",
  {
    id: smallint("id").primaryKey().default(1),
    companyName: text("company_name").notNull().default(""),
    postalAddress: text("postal_address").notNull().default(""),
    unsubscribeText: text("unsubscribe_text")
      .notNull()
      .default("If you'd prefer not to hear from me again, you can unsubscribe here:"),
    defaultTimezone: text("default_timezone").notNull().default("UTC"),
    updatedAt: updatedAt(),
  },
  (t) => [check("app_settings_singleton", sql`${t.id} = 1`)],
);

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export const leadImports = pgTable(
  "lead_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fileName: text("file_name").notNull(),
    fileType: text("file_type").notNull(),
    status: importStatus("status").notNull().default("processing"),
    duplicateStrategy: text("duplicate_strategy").notNull().default("skip"),
    columnMapping: jsonb("column_mapping").$type<Record<string, string>>().notNull().default({}),
    totalRows: integer("total_rows").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    updatedCount: integer("updated_count").notNull().default(0),
    unchangedCount: integer("unchanged_count").notNull().default(0),
    rejectedCount: integer("rejected_count").notNull().default(0),
    excludedCount: integer("excluded_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    completedAt: tsz("completed_at"),
  },
  (t) => [index("lead_imports_created_idx").on(t.createdAt)],
);

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Normalised (trimmed, lower-cased) address. Unique across the workspace. */
    email: text("email").notNull(),
    emailValid: boolean("email_valid").notNull().default(true),
    firstName: text("first_name"),
    lastName: text("last_name"),
    fullName: text("full_name"),
    company: text("company"),
    website: text("website"),
    jobTitle: text("job_title"),
    customFields: jsonb("custom_fields").$type<Record<string, string>>().notNull().default({}),
    /** Data-quality flags computed on import, e.g. missing_first_name, role_account. */
    flags: text("flags").array().notNull().default(sql`'{}'::text[]`),
    excluded: boolean("excluded").notNull().default(false),
    sourceImportId: uuid("source_import_id").references(() => leadImports.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("leads_email_key").on(t.email),
    index("leads_created_idx").on(t.createdAt),
    index("leads_company_idx").on(t.company),
  ],
);

/** Which leads each import touched (created or matched), so a campaign can target "everyone from import X". */
export const leadImportItems = pgTable(
  "lead_import_items",
  {
    importId: uuid("import_id")
      .notNull()
      .references(() => leadImports.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    outcome: text("outcome").notNull(), // created | updated | unchanged
    rowNumber: integer("row_number"),
  },
  (t) => [primaryKey({ columns: [t.importId, t.leadId] }), index("lead_import_items_lead_idx").on(t.leadId)],
);

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export const emailTemplates = pgTable(
  "email_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    archivedAt: tsz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("email_templates_updated_idx").on(t.updatedAt)],
);

// ---------------------------------------------------------------------------
// Sending accounts
// ---------------------------------------------------------------------------

export const sendingAccounts = pgTable(
  "sending_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: accountProvider("provider").notNull(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull().default(""),
    status: accountStatus("status").notNull().default("active"),
    /** AES-256-GCM ciphertext (see server/crypto.ts). Never sent to the browser. */
    encryptedRefreshToken: text("encrypted_refresh_token"),
    encryptedAccessToken: text("encrypted_access_token"),
    authMethod: accountAuthMethod("auth_method").notNull().default("oauth"),
    /** AES-256-GCM ciphertext of a Google app password, or of the SMTP password for provider "smtp". Never sent to the browser. */
    encryptedAppPassword: text("encrypted_app_password"),
    /** Provider "smtp" only: the mail server this mailbox sends through. The login name defaults to the address. */
    smtpHost: text("smtp_host"),
    smtpPort: integer("smtp_port"),
    smtpUsername: text("smtp_username"),
    accessTokenExpiresAt: tsz("access_token_expires_at"),
    scopes: text("scopes"),
    dailyLimit: integer("daily_limit").notNull().default(100),
    minIntervalSeconds: integer("min_interval_seconds").notNull().default(90),
    /** Earliest time the dispatcher may queue the next message for this account. */
    nextAvailableAt: tsz("next_available_at").notNull().defaultNow(),
    rateLimitedUntil: tsz("rate_limited_until"),
    lastError: text("last_error"),
    lastUsedAt: tsz("last_used_at"),
    /** Last "send a test email" attempt on this account, and the provider's error if it failed. Reset whenever credentials change. */
    lastTestAt: tsz("last_test_at"),
    lastTestError: text("last_test_error"),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("sending_accounts_provider_email_key").on(t.provider, t.email),
    check("sending_accounts_daily_limit_range", sql`${t.dailyLimit} between 1 and 2000`),
    check("sending_accounts_interval_range", sql`${t.minIntervalSeconds} between 10 and 86400`),
  ],
);

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: campaignStatus("status").notNull().default("draft"),
    templateId: uuid("template_id").references(() => emailTemplates.id, { onDelete: "set null" }),
    /** Snapshot of the template taken when messages are generated ("reset to template" uses this). */
    subjectTemplate: text("subject_template"),
    bodyTemplate: text("body_template"),
    timezone: text("timezone").notNull().default("UTC"),
    /** Sending window in minutes after local midnight, [start, end). */
    windowStartMinute: smallint("window_start_minute").notNull().default(540),
    windowEndMinute: smallint("window_end_minute").notNull().default(1020),
    /** ISO weekdays allowed to send on, 1 = Monday … 7 = Sunday. */
    sendDays: smallint("send_days").array().notNull().default(sql`'{1,2,3,4,5}'::smallint[]`),
    dailyLimit: integer("daily_limit").notNull().default(50),
    intervalSeconds: integer("interval_seconds").notNull().default(120),
    scheduledAt: tsz("scheduled_at"),
    generatedAt: tsz("generated_at"),
    startedAt: tsz("started_at"),
    pausedAt: tsz("paused_at"),
    completedAt: tsz("completed_at"),
    cancelledAt: tsz("cancelled_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("campaigns_status_idx").on(t.status),
    check("campaigns_window_valid", sql`${t.windowStartMinute} >= 0 and ${t.windowEndMinute} <= 1440 and ${t.windowStartMinute} < ${t.windowEndMinute}`),
    check("campaigns_daily_limit_range", sql`${t.dailyLimit} between 1 and 2000`),
    check("campaigns_interval_range", sql`${t.intervalSeconds} between 10 and 86400`),
  ],
);

export const campaignSendingAccounts = pgTable(
  "campaign_sending_accounts",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    sendingAccountId: uuid("sending_account_id")
      .notNull()
      .references(() => sendingAccounts.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.sendingAccountId] }),
    index("campaign_sending_accounts_account_idx").on(t.sendingAccountId),
  ],
);

export const campaignLeads = pgTable(
  "campaign_leads",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "restrict" }),
    addedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.leadId] }), index("campaign_leads_lead_idx").on(t.leadId)],
);

/**
 * One personalised email per (campaign, lead). The unique constraint is the first line of
 * duplicate-send defence; the status machine and the `queued -> sending` claim are the second.
 */
export const generatedMessages = pgTable(
  "generated_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "restrict" }),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    isEdited: boolean("is_edited").notNull().default(false),
    missingVariables: text("missing_variables").array().notNull().default(sql`'{}'::text[]`),
    status: messageStatus("status").notNull().default("pending"),
    statusReason: text("status_reason"),
    approvedAt: tsz("approved_at"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    sendingAccountId: uuid("sending_account_id").references(() => sendingAccounts.id, {
      onDelete: "set null",
    }),
    queuedAt: tsz("queued_at"),
    sentAt: tsz("sent_at"),
    /** True when "sent" through the local test provider: nothing was delivered. */
    isTest: boolean("is_test").notNull().default(false),
    rfcMessageId: text("rfc_message_id"),
    providerMessageId: text("provider_message_id"),
    providerThreadId: text("provider_thread_id"),
    attemptCount: integer("attempt_count").notNull().default(0),
    lastErrorCode: text("last_error_code"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("generated_messages_campaign_lead_key").on(t.campaignId, t.leadId),
    uniqueIndex("generated_messages_campaign_email_key").on(t.campaignId, t.toEmail),
    index("generated_messages_campaign_status_idx").on(t.campaignId, t.status),
    index("generated_messages_account_sent_idx").on(t.sendingAccountId, t.sentAt),
    index("generated_messages_active_idx")
      .on(t.status, t.updatedAt)
      .where(sql`${t.status} in ('queued', 'sending')`),
    // Nothing reaches the send path without an explicit approval.
    check(
      "generated_messages_requires_approval",
      sql`${t.status} not in ('queued', 'sending', 'sent') or ${t.approvedAt} is not null`,
    ),
    check("generated_messages_sent_has_time", sql`${t.status} <> 'sent' or ${t.sentAt} is not null`),
  ],
);

/** Durable mirror of BullMQ work; used to rebuild the queue after a Redis loss or restart. */
export const sendingJobs = pgTable(
  "sending_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => generatedMessages.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    sendingAccountId: uuid("sending_account_id")
      .notNull()
      .references(() => sendingAccounts.id, { onDelete: "cascade" }),
    status: sendingJobStatus("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // At most one live job per message: the queue can never hold the same email twice.
    uniqueIndex("sending_jobs_one_live_per_message")
      .on(t.messageId)
      .where(sql`${t.status} in ('queued', 'active')`),
    index("sending_jobs_status_idx").on(t.status, t.createdAt),
  ],
);

export const sendingLogs = pgTable(
  "sending_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    messageId: uuid("message_id").references(() => generatedMessages.id, { onDelete: "set null" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    sendingAccountId: uuid("sending_account_id").references(() => sendingAccounts.id, {
      onDelete: "set null",
    }),
    toEmail: text("to_email"),
    attempt: integer("attempt").notNull().default(1),
    outcome: sendOutcome("outcome").notNull(),
    isTest: boolean("is_test").notNull().default(false),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    providerMessageId: text("provider_message_id"),
    durationMs: integer("duration_ms"),
    createdAt: createdAt(),
  },
  (t) => [
    index("sending_logs_created_idx").on(t.createdAt),
    index("sending_logs_campaign_idx").on(t.campaignId, t.createdAt),
    index("sending_logs_message_idx").on(t.messageId),
  ],
);

// ---------------------------------------------------------------------------
// Compliance
// ---------------------------------------------------------------------------

export const suppressions = pgTable(
  "suppressions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: suppressionKind("kind").notNull(),
    /** Lower-cased email address or bare domain. */
    value: text("value").notNull(),
    reason: suppressionReason("reason").notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("suppressions_kind_value_key").on(t.kind, t.value)],
);

export const unsubscribeRecords = pgTable(
  "unsubscribe_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    messageId: uuid("message_id").references(() => generatedMessages.id, { onDelete: "set null" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    method: text("method").notNull(), // link | one_click | manual
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("unsubscribe_records_email_idx").on(t.email), index("unsubscribe_records_created_idx").on(t.createdAt)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_logs_created_idx").on(t.createdAt),
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
    index("audit_logs_action_idx").on(t.action, t.createdAt),
  ],
);

/** Heartbeat written by each worker process so the UI can tell whether sending can happen. */
export const workerHeartbeats = pgTable("worker_heartbeats", {
  workerId: text("worker_id").primaryKey(),
  hostname: text("hostname").notNull(),
  startedAt: tsz("started_at").notNull(),
  lastSeenAt: tsz("last_seen_at").notNull(),
});

export type User = typeof users.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type LeadImport = typeof leadImports.$inferSelect;
export type EmailTemplate = typeof emailTemplates.$inferSelect;
export type SendingAccount = typeof sendingAccounts.$inferSelect;
export type Campaign = typeof campaigns.$inferSelect;
export type GeneratedMessage = typeof generatedMessages.$inferSelect;
export type CampaignStatus = (typeof campaignStatus.enumValues)[number];
export type MessageStatus = (typeof messageStatus.enumValues)[number];
export type AccountStatus = (typeof accountStatus.enumValues)[number];

// LinkedIn identity and provider accounts belong to the operator. Provider API keys remain server-side.
export const linkedinIdentities = pgTable("linkedin_identities", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  subject: text("subject").notNull().unique(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  updatedAt: updatedAt(),
});

/** Rolling manual workload targets for one operator. */
export const linkedinTargets = pgTable("linkedin_targets", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  requests: integer("requests").notNull().default(3),
  messages: integer("messages").notNull().default(3),
  updatedAt: updatedAt(),
}, (t) => [
  check("linkedin_requests_target_bounds", sql`${t.requests} between 0 and 100`),
  check("linkedin_messages_target_bounds", sql`${t.messages} between 0 and 100`),
]);

/** One verified sending account per operator. LinkedIn credentials are held by the provider. */
export const linkedinAccounts = pgTable("linkedin_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  providerAccountId: text("provider_account_id").notNull().unique(),
  providerUserId: text("provider_user_id").notNull().default(""),
  status: text("status", { enum: ["connecting", "connected", "disconnected", "error"] }).notNull().default("connecting"),
  name: text("name").notNull().default(""),
  profileUrl: text("profile_url").notNull().default(""),
  lastSyncedAt: tsz("last_synced_at"),
  lastError: text("last_error"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * A LinkedIn browser session the operator pasted in. `cookiesEncrypted` is AES-256-GCM ciphertext
 * (see crypto.ts) of the allow-listed cookies; it is never returned to the browser.
 */
export const linkedinSessions = pgTable("linkedin_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  cookiesEncrypted: text("cookies_encrypted").notNull(),
  cookieNames: text("cookie_names").array().notNull().default(sql`'{}'::text[]`),
  expiresAt: tsz("expires_at"),
  status: text("status", { enum: ["active", "expired", "revoked", "cooling_down"] }).notNull().default("active"),
  /** private: the inbox shows only what this platform recorded. full: LinkedIn's own inbox is synced and repliable. */
  accessLevel: text("access_level", { enum: ["private", "full"] }).notNull().default("private"),
  /** Who LinkedIn says owns the cookie, read from LinkedIn itself and never from user input. */
  memberId: text("member_id"),
  publicIdentifier: text("public_identifier"),
  memberName: text("member_name"),
  verifiedAt: tsz("verified_at"),
  /** Captured once at connect time so later calls look like the same browser throughout the session's life. */
  userAgent: text("user_agent"),
  lastError: text("last_error"),
  /** While status is "cooling_down", no call is made to LinkedIn at all until this passes. */
  coolingDownUntil: tsz("cooling_down_until"),
  /** Diagnostic from the most recent inbox sync (element/parse counts, or the failure), not shown as an error. */
  lastSyncNote: text("last_sync_note"),
  lastSyncAt: tsz("last_sync_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  // One LinkedIn member can be attached to one platform user only, so a cookie can't be reused under a second login.
  uniqueIndex("linkedin_sessions_member_key").on(t.memberId),
]);

/** A LinkedIn conversation synced for a user whose session has full access. */
export const linkedinThreads = pgTable("linkedin_threads", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  conversationId: text("conversation_id").notNull(),
  participantName: text("participant_name").notNull().default(""),
  participantUrl: text("participant_url").notNull().default(""),
  snippet: text("snippet").notNull().default(""),
  unread: boolean("unread").notNull().default(false),
  lastActivityAt: tsz("last_activity_at"),
  syncedAt: tsz("synced_at"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("linkedin_threads_conversation_key").on(t.userId, t.conversationId),
  index("linkedin_threads_activity_idx").on(t.userId, t.lastActivityAt),
]);

export const linkedinMessages = pgTable("linkedin_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  threadId: uuid("thread_id").notNull().references(() => linkedinThreads.id, { onDelete: "cascade" }),
  externalId: text("external_id").notNull(),
  direction: text("direction", { enum: ["in", "out"] }).notNull(),
  body: text("body").notNull().default(""),
  sentAt: tsz("sent_at").notNull(),
  /** "platform" for messages sent from this app's inbox, "linkedin" for ones read from LinkedIn. */
  source: text("source", { enum: ["linkedin", "platform"] }).notNull().default("linkedin"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("linkedin_messages_external_key").on(t.threadId, t.externalId),
  index("linkedin_messages_thread_idx").on(t.threadId, t.sentAt),
]);

/** Short-lived, single-use account-link attempts; the callback token is never stored in plaintext. */
export const linkedinAuthSessions = pgTable("linkedin_auth_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: tsz("expires_at").notNull(),
  consumedAt: tsz("consumed_at"),
  createdAt: createdAt(),
}, (t) => [index("linkedin_auth_sessions_expiry_idx").on(t.expiresAt)]);

export const linkedinSequences = pgTable("linkedin_sequences", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sequence: jsonb("sequence").$type<import("../../lib/linkedin").Sequence>().notNull(),
  graph: jsonb("graph").$type<import("../../lib/linkedin-flow").SequenceGraph>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("linkedin_sequences_owner_name_key").on(t.userId, t.name), index("linkedin_sequences_owner_idx").on(t.userId, t.updatedAt)]);

export const linkedinCampaigns = pgTable("linkedin_campaigns", {
  stoppedAt: tsz("stopped_at"),
  automationEnabled: boolean("automation_enabled").notNull().default(false),
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  senderName: text("sender_name").notNull(),
  senderUrl: text("sender_url").notNull(),
  plan: text("plan", { enum: ["basic", "premium", "sales"] }).notNull(),
  mode: text("mode", { enum: ["connect", "inmail"] }).notNull(),
  sequence: jsonb("sequence").$type<import("../../lib/linkedin").Sequence>().notNull(),
  graph: jsonb("graph").$type<import("../../lib/linkedin-flow").SequenceGraph>(),
  paused: boolean("paused").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index("linkedin_campaign_owner_idx").on(t.userId, t.createdAt)]);

export const linkedinPeople = pgTable("linkedin_people", {
  providerPersonId: text("provider_person_id"),
  providerChatId: text("provider_chat_id"),
  lastSyncedAt: tsz("last_synced_at"),
  automationError: text("automation_error"),
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id").notNull().references(() => linkedinCampaigns.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
  profileUrl: text("profile_url").notNull(),
  email: text("email").notNull().default(""),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  company: text("company").notNull(),
  connected: boolean("connected").notNull(),
  step: text("step").$type<import("../../lib/linkedin").Step>().notNull(),
  activeNodeId: text("active_node_id"),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull().defaultNow(),
  version: integer("version").notNull().default(0),
  handedOffAt: tsz("handed_off_at"),
  history: jsonb("history").$type<import("../../lib/linkedin-types").HistoryItem[]>().notNull().default([]),
}, (t) => [
  index("linkedin_queue_idx").on(t.campaignId, t.dueAt),
  uniqueIndex("linkedin_campaign_profile_key").on(t.campaignId, t.profileUrl),
  // Concurrent imports and paused campaigns must not double-enrol the same person.
  uniqueIndex("linkedin_active_profile_key").on(t.profileUrl)
    .where(sql`${t.step} not in ('done', 'stopped', 'replied')`),
]);

/** Durable record written before each external mutation. An ambiguous send is never retried blindly. */
export const linkedinAutomationJobs = pgTable("linkedin_automation_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id").notNull().references(() => linkedinAccounts.id, { onDelete: "cascade" }),
  personId: uuid("person_id").notNull().references(() => linkedinPeople.id, { onDelete: "cascade" }),
  action: text("action", { enum: ["invite", "message"] }).notNull(),
  status: text("status", { enum: ["pending", "sending", "sent", "failed", "uncertain"] }).notNull().default("pending"),
  body: text("body").notNull().default(""),
  providerActionId: text("provider_action_id"),
  providerChatId: text("provider_chat_id"),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("linkedin_automation_person_action_key").on(t.personId, t.action),
  index("linkedin_automation_account_status_idx").on(t.accountId, t.status, t.updatedAt),
]);
