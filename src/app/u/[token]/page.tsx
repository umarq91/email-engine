import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CheckCircle2, MailX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getSettings } from "@/server/settings";
import { resolveUnsubscribeToken, unsubscribe } from "@/server/unsubscribe";

export const metadata = { title: "Unsubscribe", robots: { index: false } };
/** Decides where to send the visitor from request-time data before rendering anything. */
export const instant = false;

function maskEmail(email: string) {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 2)}${"•".repeat(Math.max(1, local.length - 2))}@${domain}`;
}

export default async function UnsubscribePage({ params, searchParams }: PageProps<"/u/[token]">) {
  const { token } = await params;
  const { done } = await searchParams;
  const [m, settings] = await Promise.all([resolveUnsubscribeToken(token), getSettings()]);

  async function confirm() {
    "use server";
    const h = await headers();
    await unsubscribe(token, "link", { ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: h.get("user-agent") });
    redirect(`/u/${encodeURIComponent(token)}?done=1`);
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 px-4">
      <Card className="w-full max-w-md">
        <CardContent className="space-y-4 py-4 text-center">
          {!m ? (
            <>
              <MailX className="mx-auto size-8 text-muted-foreground" />
              <h1 className="text-lg font-semibold">This link is not valid</h1>
              <p className="text-sm text-muted-foreground">It may have been copied incompletely. Reply to the email and ask to be removed instead.</p>
            </>
          ) : done ? (
            <>
              <CheckCircle2 className="mx-auto size-8 text-success" />
              <h1 className="text-lg font-semibold">You’re unsubscribed</h1>
              <p className="text-sm text-muted-foreground">
                {maskEmail(m.email)} will not receive further emails{settings.companyName ? ` from ${settings.companyName}` : ""}.
              </p>
            </>
          ) : (
            <>
              <MailX className="mx-auto size-8 text-muted-foreground" />
              <h1 className="text-lg font-semibold">Unsubscribe {maskEmail(m.email)}?</h1>
              <p className="text-sm text-muted-foreground">You won’t receive any more emails{settings.companyName ? ` from ${settings.companyName}` : ""}.</p>
              <form action={confirm}>
                <Button type="submit" size="lg" className="w-full">
                  Unsubscribe
                </Button>
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
