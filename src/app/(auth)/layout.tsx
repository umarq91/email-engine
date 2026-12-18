import { Mail } from "lucide-react";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-shell p-4 sm:p-6">
      <div className="flex w-full max-w-4xl overflow-hidden rounded-[32px] bg-background ring-1 ring-border">
        <div className="card-feature relative hidden w-5/12 flex-col justify-between p-10 md:flex">
          <div className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <span className="flex size-9 items-center justify-center rounded-full bg-white/15">
              <Mail className="size-[18px]" />
            </span>
            Email Engine
          </div>
          <div className="space-y-3">
            <h2 className="text-3xl leading-tight font-semibold tracking-tight">Outreach you review before it goes out.</h2>
            <p className="text-sm leading-relaxed opacity-80">Import leads, personalise from your template, approve every message, and send on a schedule that respects your limits.</p>
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-center px-6 py-12 sm:px-12">
          <div className="mb-8 flex items-center gap-2.5 text-lg font-semibold tracking-tight md:hidden">
            <span className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Mail className="size-[18px]" />
            </span>
            Email Engine
          </div>
          <div className="w-full max-w-sm">{children}</div>
        </div>
      </div>
    </div>
  );
}
