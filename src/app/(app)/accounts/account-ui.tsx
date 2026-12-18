"use client";

import { useState, useTransition } from "react";
import { FlaskConical, Loader2, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createTestAccount, updateAccount } from "./actions";

export function AddTestAccountButton() {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <FlaskConical /> Add test account
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            start(async () => {
              const res = await createTestAccount({ email: String(fd.get("email")), displayName: String(fd.get("displayName")) });
              if (res.ok) {
                toast.success(res.message ?? "Added");
                setOpen(false);
              } else toast.error(res.error);
            });
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>Add a local test account</DialogTitle>
            <DialogDescription>
              A test account runs the whole pipeline — queue, limits, windows, logging — but writes each email to the local outbox folder instead of
              delivering it. Every message it handles is labelled <strong>Simulated</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="displayName">From name</Label>
            <Input id="displayName" name="displayName" placeholder="Jamie from Acme" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email">From address</Label>
            <Input id="email" name="email" type="email" required placeholder="jamie@acme.test" />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Plus />}
              Add test account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditAccountButton({
  account,
}: {
  account: { id: string; email: string; displayName: string; dailyLimit: number; minIntervalSeconds: number; provider: string };
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          <Pencil /> Limits
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            start(async () => {
              const res = await updateAccount(account.id, Object.fromEntries(fd));
              if (res.ok) {
                toast.success(res.message ?? "Saved");
                setOpen(false);
              } else toast.error(res.error);
            });
          }}
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{account.email}</DialogTitle>
            <DialogDescription>
              These limits apply to everything sent from this address, across all campaigns.
              {account.provider === "gmail" && " Google allows about 500/day for free Gmail and 2,000/day for Workspace; stay well below while the address warms up."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="displayName">From name</Label>
            <Input id="displayName" name="displayName" defaultValue={account.displayName} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="dailyLimit">Max emails per 24 h</Label>
              <Input id="dailyLimit" name="dailyLimit" type="number" min={1} max={2000} defaultValue={account.dailyLimit} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="minIntervalSeconds">Min. seconds between emails</Label>
              <Input id="minIntervalSeconds" name="minIntervalSeconds" type="number" min={10} max={86400} defaultValue={account.minIntervalSeconds} />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
