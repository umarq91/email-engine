import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { leads, suppressions } from "@/server/db/schema";
import { createLead } from "@/server/leads";
import { resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

describe("createLead (manual entry)", () => {
  it("saves a lead with standard and custom fields, lower-casing the address", async () => {
    const res = await createLead({
      email: "  Jane@Acme.COM ",
      firstName: " Jane ",
      lastName: "Smith",
      company: "Acme",
      customFields: [{ name: "Their post", value: "your note on Loom" }, { name: "", value: "" }],
    });
    expect(res).toMatchObject({ ok: true, email: "jane@acme.com", suppressed: false });
    const [row] = await db.select().from(leads);
    expect(row).toMatchObject({ email: "jane@acme.com", emailValid: true, firstName: "Jane", fullName: "Jane Smith", company: "Acme" });
    expect(row.customFields).toEqual({ their_post: "your note on Loom" });
    expect(row.sourceImportId).toBeNull();
    expect(row.flags).toEqual([]);
  });

  it("flags missing data the same way an import does", async () => {
    await createLead({ email: "info@acme.com" });
    const [row] = await db.select().from(leads);
    expect(row.flags).toEqual(expect.arrayContaining(["role_account", "missing_first_name", "missing_company"]));
  });

  it("rejects an invalid address and saves nothing", async () => {
    const res = await createLead({ email: "not-an-email" });
    expect(res.ok).toBe(false);
    expect(await db.select().from(leads)).toHaveLength(0);
  });

  it("never overwrites an address that already exists, whatever its case", async () => {
    await createLead({ email: "jane@acme.com", firstName: "Jane" });
    const again = await createLead({ email: "JANE@acme.com", firstName: "Someone else" });
    expect(again).toMatchObject({ ok: false });
    const rows = await db.select().from(leads);
    expect(rows).toHaveLength(1);
    expect(rows[0].firstName).toBe("Jane");
  });

  it("rejects an extra field that shadows a standard one, or is repeated", async () => {
    expect(await createLead({ email: "a@acme.com", customFields: [{ name: "Company", value: "x" }] })).toMatchObject({ ok: false });
    expect(
      await createLead({ email: "a@acme.com", customFields: [{ name: "Hook", value: "1" }, { name: "hook", value: "2" }] }),
    ).toMatchObject({ ok: false });
    expect(await db.select().from(leads)).toHaveLength(0);
  });

  it("saves a suppressed address but reports it, so it is never emailed", async () => {
    await db.insert(suppressions).values({ kind: "email", value: "no@acme.com", reason: "manual" });
    const res = await createLead({ email: "no@acme.com" });
    expect(res).toMatchObject({ ok: true, suppressed: true });
  });
});
