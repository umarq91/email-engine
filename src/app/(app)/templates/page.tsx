import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { Lift, Stagger, StaggerItem } from "@/components/motion";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatRelative, pluralize } from "@/lib/format";
import { displayFields } from "@/lib/email-fields";
import { listVariables } from "@/lib/template";
import { requireUser } from "@/server/auth/session";
import { listTemplates } from "@/server/templates";

/** The page reads the session and live data, so there is no static shell worth prerendering. */
export const instant = false;

export const metadata = { title: "Templates" };

export default async function TemplatesPage() {
  await requireUser();
  const templates = await listTemplates();
  return (
    <>
      <PageHeader
        title="Email templates"
        description="Write an email once and reuse it. Names and companies are filled in for each person."
        actions={
          <Button asChild>
            <Link href="/templates/new">
              <Plus /> New template
            </Link>
          </Button>
        }
      />
      {templates.length ? (
        <Stagger className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {templates.map(({ template: t, campaignCount }) => {
            const vars = [...new Set([...listVariables(t.subject), ...listVariables(t.body)])];
            return (
              <StaggerItem key={t.id}>
              <Link href={`/templates/${t.id}`} className="group block h-full">
                <Lift className="h-full">
                <Card className="h-full transition-colors group-hover:border-foreground/20">
                  <CardContent className="flex h-full flex-col gap-3">
                    <div className="space-y-1">
                      <h3 className="font-medium">{t.name}</h3>
                      <p className="truncate text-sm text-muted-foreground">{displayFields(t.subject).text}</p>
                    </div>
                    <p className="line-clamp-3 text-sm whitespace-pre-line text-muted-foreground/80">{displayFields(t.body).text}</p>
                    <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-xs text-muted-foreground">
                      <span>{pluralize(vars.length, "personal detail")}</span>
                      <span>{pluralize(campaignCount, "campaign")}</span>
                      <span className="ml-auto">Edited {formatRelative(t.updatedAt)}</span>
                    </div>
                  </CardContent>
                </Card>
                </Lift>
              </Link>
              </StaggerItem>
            );
          })}
        </Stagger>
      ) : (
        <EmptyState
          icon={FileText}
          title="No templates yet"
          description="Write an email once, then reuse it for any campaign. We fill in each person’s name and company."
          action={
            <Button asChild>
              <Link href="/templates/new">
                <Plus /> New template
              </Link>
            </Button>
          }
        />
      )}
    </>
  );
}
