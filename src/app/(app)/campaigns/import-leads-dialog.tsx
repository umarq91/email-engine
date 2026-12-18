"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ImportWizard, type EmbeddedImportResult } from "../leads/import/import-wizard";

/**
 * The same import as the Leads page (upload, map columns, review, import), shown in place so the person never
 * leaves the campaign they are building. The new leads are saved to the workspace as usual.
 */
export function ImportLeadsDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (r: EmbeddedImportResult) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-5xl" onSubmit={(e) => e.stopPropagation()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Import leads from a file</DialogTitle>
          <DialogDescription>Upload a CSV or Excel file. Columns are detected for you and every row is checked before it is saved. The imported leads are added to this campaign.</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so each import starts from a clean upload step. */}
        {open && <ImportWizard embedded={{ actionLabel: "Add these leads to the campaign", onDone }} />}
      </DialogContent>
    </Dialog>
  );
}
