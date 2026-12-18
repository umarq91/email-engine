"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/server/audit";
import { createSession, createUser, destroySession, getCurrentUser, hasAnyUser, login } from "@/server/auth/session";

export type FormState = { error?: string } | undefined;

const safeNext = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
};

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password." };
  const res = await login(email, password);
  if (!res.ok) return { error: res.error };
  redirect(safeNext(form.get("next")));
}

const setupSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: z.string().trim().email("Enter a valid email"),
  password: z.string().min(12, "Use at least 12 characters").max(200),
});

export async function setupAction(_prev: FormState, form: FormData): Promise<FormState> {
  if (await hasAnyUser()) return { error: "This workspace is already set up. Sign in instead." };
  const parsed = setupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const user = await createUser({ ...parsed.data, role: "owner" });
  await audit({ userId: user.id, action: "auth.workspace_created", entityType: "user", entityId: user.id });
  await createSession(user.id);
  redirect("/");
}

export async function logoutAction() {
  const user = await getCurrentUser();
  await destroySession();
  if (user) await audit({ userId: user.id, action: "auth.logout", entityType: "user", entityId: user.id });
  redirect("/login");
}
