/**
 * "Is this sending account ready to send real mail?" as a plain checklist. Pure so the same rules
 * drive the Accounts page and the tests.
 */
export type ReadinessInput = {
  provider: "gmail" | "smtp" | "test";
  status: string;
  displayName: string;
  lastTestAt: Date | null;
  lastTestError: string | null;
  rateLimitedUntil?: Date | null;
  workerOnline: boolean;
};

export type ReadinessCheck = {
  id: "login" | "test" | "worker" | "name";
  /** `required` checks decide "Ready to send"; `advice` checks only improve deliverability. */
  level: "required" | "advice";
  ok: boolean;
  label: string;
  detail: string;
};

export type Readiness = { ready: boolean; checks: ReadinessCheck[]; firstProblem: string | null };

const STATUS_PROBLEM: Record<string, string> = {
  reauth_required: "The saved password no longer works. Reconnect the account.",
  rate_limited: "Your email provider asked for a short break. Sending resumes on its own.",
  error: "The last email couldn’t be sent. Check the message below, then resume.",
  disconnected: "Disconnected.",
};

export function accountReadiness(a: ReadinessInput, relative: (d: Date) => string): Readiness {
  const checks: ReadinessCheck[] = [
    a.status === "active"
      ? { id: "login", level: "required", ok: true, label: "Signed in", detail: "This account is connected." }
      : { id: "login", level: "required", ok: false, label: "Signed in", detail: STATUS_PROBLEM[a.status] ?? "The account is not active." },
    a.lastTestAt && !a.lastTestError
      ? { id: "test", level: "required", ok: true, label: "Test email sent", detail: `A test email went out ${relative(a.lastTestAt)}.` }
      : a.lastTestAt && a.lastTestError
        ? { id: "test", level: "required", ok: false, label: "Test email sent", detail: `The last test failed ${relative(a.lastTestAt)}: ${a.lastTestError}` }
        : { id: "test", level: "required", ok: false, label: "Test email sent", detail: "Not tested yet. Send yourself a test email to check it works." },
    a.workerOnline
      ? { id: "worker", level: "required", ok: true, label: "Email sending is on", detail: "Approved emails go out on schedule." }
      : { id: "worker", level: "required", ok: false, label: "Email sending is on", detail: "Email sending is switched off for the whole workspace, so nothing would go out. Ask the person who looks after Email Engine to turn it on." },
    a.displayName.trim()
      ? { id: "name", level: "advice", ok: true, label: "Sender name added", detail: `Recipients see “${a.displayName.trim()}”.` }
      : { id: "name", level: "advice", ok: false, label: "Sender name added", detail: "No sender name yet. Emails without one land in spam more often. Add it under Name and limits." },
  ];
  const firstProblem = checks.find((c) => c.level === "required" && !c.ok)?.detail ?? null;
  return { ready: firstProblem === null, checks, firstProblem };
}
