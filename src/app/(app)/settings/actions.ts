"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { pluralize } from "@/lib/format";
import { isValidTimezone } from "@/lib/schedule";
import { audit } from "@/server/audit";
import { createUser, requireOwner, requireUser } from "@/server/auth/session";
import { hashPassword, verifyPassword } from "@/server/crypto";
import { db } from "@/server/db";
import { appSettings, sessions, suppressions, users } from "@/server/db/schema";
import { parseSuppressionInput, skipSuppressedMessages } from "@/server/suppression";

const settingsSchema = z.object({
  companyName: z.string().trim().max(200),
  postalAddress: z.string().trim().max(500),
  // Empty leaves the visible opt-out line out of the footer.
  unsubscribeText: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === "" || v.length >= 10, "Unsubscribe text is too short"),
  defaultTimezone: z.string().refine(isValidTimezone, "Unknown timezone"),
});

export async function saveSettings(input: unknown): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  await db.update(appSettings).set({ ...parsed.data, updatedAt: new Date() }).where(eq(appSettings.id, 1));
  await audit({ userId: user.id, action: "settings.updated", entityType: "settings" });
  revalidatePath("/settings");
  return { ok: true, message: "Settings saved" };
}

export async function addSuppressions(raw: string): Promise<ActionResult> {
  const user = await requireUser();
  const { entries, invalid } = parseSuppressionInput(String(raw ?? "").slice(0, 200_000));
  if (!entries.length) return { ok: false, error: invalid.length ? `Not an email or domain: ${invalid.slice(0, 3).join(", ")}` : "Enter at least one email or domain." };
  let added = 0;
  for (let i = 0; i < entries.length; i += 5000) {
    const rows = await db
      .insert(suppressions)
      .values(entries.slice(i, i + 5000).map((e) => ({ ...e, reason: "manual" as const, createdBy: user.id })))
      .onConflictDoNothing()
      .returning({ id: suppressions.id });
    added += rows.length;
  }
  const skipped = await skipSuppressedMessages();
  await audit({ userId: user.id, action: "suppression.added", entityType: "suppression", metadata: { count: added, messagesSkipped: skipped } });
  revalidatePath("/settings");
  return {
    ok: true,
    message: `${pluralize(added, "entry", "entries")} added${skipped ? ` · ${pluralize(skipped, "unsent message")} skipped` : ""}${invalid.length ? ` · ${invalid.length} ignored as invalid` : ""}`,
  };
}

export async function removeSuppression(id: string): Promise<ActionResult> {
  const user = await requireUser();
  const [row] = await db.delete(suppressions).where(eq(suppressions.id, z.string().uuid().parse(id))).returning();
  if (!row) return { ok: false, error: "Not found" };
  await audit({ userId: user.id, action: "suppression.removed", entityType: "suppression", metadata: { value: row.value, reason: row.reason } });
  revalidatePath("/settings");
  return { ok: true, message: `${row.value} can be contacted again` };
}

const newUserSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().email("Enter a valid email"),
  password: z.string().min(12, "Temporary password must be at least 12 characters").max(200),
});

export async function addTeammate(input: unknown): Promise<ActionResult> {
  const owner = await requireOwner();
  const parsed = newUserSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    const u = await createUser({ ...parsed.data, role: "member" });
    await audit({ userId: owner.id, action: "user.created", entityType: "user", entityId: u.id, metadata: { email: u.email } });
  } catch {
    return { ok: false, error: "A user with this email already exists." };
  }
  revalidatePath("/settings");
  return { ok: true, message: "Teammate added. Share the temporary password with them securely." };
}

export async function setUserDisabled(userId: string, disabled: boolean): Promise<ActionResult> {
  const owner = await requireOwner();
  const id = z.string().uuid().parse(userId);
  if (id === owner.id) return { ok: false, error: "You can’t disable your own account." };
  await db.update(users).set({ disabledAt: disabled ? new Date() : null }).where(and(eq(users.id, id), inArray(users.role, ["member"])));
  if (disabled) await db.delete(sessions).where(eq(sessions.userId, id));
  await audit({ userId: owner.id, action: disabled ? "user.disabled" : "user.enabled", entityType: "user", entityId: id });
  revalidatePath("/settings");
  return { ok: true, message: disabled ? "User disabled and signed out" : "User re-enabled" };
}

export async function changePassword(input: { current: string; next: string }): Promise<ActionResult> {
  const user = await requireUser();
  if (String(input.next ?? "").length < 12) return { ok: false, error: "Use at least 12 characters." };
  const [u] = await db.select().from(users).where(eq(users.id, user.id));
  if (!u || !(await verifyPassword(String(input.current ?? ""), u.passwordHash))) return { ok: false, error: "Current password is incorrect." };
  await db.update(users).set({ passwordHash: await hashPassword(input.next), updatedAt: new Date() }).where(eq(users.id, user.id));
  await audit({ userId: user.id, action: "auth.password_changed", entityType: "user", entityId: user.id });
  return { ok: true, message: "Password changed" };
}
