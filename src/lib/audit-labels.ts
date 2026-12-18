/** Human-readable text for audit actions. */
export const AUDIT_LABELS: Record<string, string> = {
  "auth.login": "signed in",
  "auth.logout": "signed out",
  "auth.login_failed": "failed sign-in",
  "auth.workspace_created": "created the workspace",
  "auth.password_changed": "changed their password",
  "user.created": "added a teammate",
  "user.disabled": "disabled a teammate",
  "user.enabled": "re-enabled a teammate",
  "import.started": "started an import",
  "import.completed": "imported leads",
  "import.failed": "had an import fail",
  "leads.excluded": "excluded leads",
  "leads.included": "included leads",
  "leads.deleted": "deleted leads",
  "leads.exported": "exported leads",
  "lead.updated": "edited a lead",
  "template.created": "created a template",
  "template.updated": "edited a template",
  "template.archived": "deleted a template",
  "campaign.created": "created a campaign",
  "campaign.settings_updated": "changed campaign settings",
  "campaign.leads_added": "added leads to a campaign",
  "campaign.leads_removed": "removed leads from a campaign",
  "campaign.messages_generated": "generated messages",
  "campaign.approved": "approved a campaign",
  "campaign.started": "started sending",
  "campaign.scheduled": "scheduled a campaign",
  "campaign.paused": "paused a campaign",
  "campaign.resumed": "resumed a campaign",
  "campaign.cancelled": "cancelled a campaign",
  "campaign.deleted": "deleted a campaign",
  "messages.approved": "approved messages",
  "messages.rejected": "rejected messages",
  "messages.unreviewed": "moved messages back to pending",
  "message.edited": "edited a message",
  "message.reset": "reset a message to its template",
  "message.retry_approved": "approved a failed message for retry",
  "account.connected": "connected a Gmail account",
  "account.test_created": "added a test sending account",
  "account.updated": "changed account limits",
  "account.disconnected": "disconnected an account",
  "account.reactivated": "reactivated an account",
  "account.removed": "removed an account",
  "suppression.added": "added suppressions",
  "suppression.removed": "removed a suppression",
  "contact.unsubscribed": "Contact unsubscribed",
  "settings.updated": "updated workspace settings",
};

export function describeAudit(action: string, metadata: Record<string, unknown>): string {
  const base = AUDIT_LABELS[action] ?? action;
  const n = typeof metadata.count === "number" ? metadata.count : typeof metadata.created === "number" ? metadata.created : null;
  if (action === "contact.unsubscribed") return `${base}: ${String(metadata.email ?? "")}`;
  if (action === "account.connected" || action === "account.disconnected" || action === "account.test_created") return `${base} (${String(metadata.email ?? "")})`;
  if (action === "campaign.messages_generated") return `${base} (${Number(metadata.generated ?? 0) + Number(metadata.updated ?? 0)})`;
  return n !== null ? `${base} (${n})` : base;
}
