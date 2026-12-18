import { describe, expect, it } from "vitest";
import { extractEmails, isRoleAccount, isValidEmail, normalizeDomain, normalizeEmail } from "@/lib/email";
import { detectMapping, isImportable, normalizeRow, normalizeRows, normalizeWebsite, splitFullName, tidyName } from "@/lib/leads";

describe("email validation", () => {
  it.each([
    ["jane@example.com", true],
    ["Jane.Doe+tag@Sub.Example.co.uk", true],
    ["o'brien@example.ie", true],
    ["x@xn--bcher-kva.de", true],
    ["plainaddress", false],
    ["@example.com", false],
    ["jane@", false],
    ["jane@example", false],
    ["jane@@example.com", false],
    ["jane..doe@example.com", false],
    [".jane@example.com", false],
    ["jane@-example.com", false],
    ["jane@example.c", false],
    ["jane doe@example.com", false],
    [`${"a".repeat(65)}@example.com`, false],
  ])("%s → %s", (email, ok) => {
    expect(isValidEmail(email)).toBe(ok);
  });

  it("normalises", () => {
    expect(normalizeEmail("  Jane <JANE@Example.COM> ")).toBe("jane@example.com");
    expect(normalizeEmail("mailto:Bob@x.io")).toBe("bob@x.io");
  });

  it("extracts addresses from free text", () => {
    expect(extractEmails("Contact: Jane Doe <jane@acme.io>, or bob@acme.io.")).toEqual(["jane@acme.io", "bob@acme.io"]);
    expect(extractEmails("no email here")).toEqual([]);
  });

  it("flags role accounts and normalises domains", () => {
    expect(isRoleAccount("info@acme.io")).toBe(true);
    expect(isRoleAccount("ana@acme.io")).toBe(false);
    expect(normalizeDomain("https://www.Acme.io/about?x=1")).toBe("acme.io");
  });
});

describe("column detection", () => {
  it("maps common headers and keeps the rest as custom fields", () => {
    const m = detectMapping(["E-mail Address", "First Name", "Surname", "Organisation", "Job Title", "Web Site", "Favourite colour"]);
    expect(m).toEqual({
      "E-mail Address": "email",
      "First Name": "first_name",
      Surname: "last_name",
      Organisation: "company",
      "Job Title": "job_title",
      "Web Site": "website",
      "Favourite colour": "custom",
    });
  });

  it("assigns each standard field to one column only", () => {
    const m = detectMapping(["Email", "Work email"]);
    expect(Object.values(m).filter((v) => v === "email")).toHaveLength(1);
  });

  it("finds the email column from content when the header is unhelpful", () => {
    const rows = [{ A: "x", B: "ana@acme.io" }, { A: "y", B: "bob@acme.io" }];
    expect(detectMapping(["A", "B"], rows).B).toBe("email");
  });
});

describe("row normalisation", () => {
  const mapping = { Email: "email", Name: "full_name", Company: "company", Notes: "custom", Skip: "ignore" } as const;

  it("splits names, tidies case and keeps custom fields", () => {
    const r = normalizeRow({ Email: " ANA@ACME.IO ", Name: "dr. ANA SILVA", Company: "Acme", Notes: "met at expo", Skip: "x" }, { ...mapping }, 2);
    expect(r.email).toBe("ana@acme.io");
    expect(r.emailValid).toBe(true);
    expect(r.firstName).toBe("Ana");
    expect(r.lastName).toBe("Silva");
    expect(r.customFields).toEqual({ notes: "met at expo" });
    expect(r.flags).toEqual([]);
  });

  it("extracts an email from another column when the mapped one is empty", () => {
    const r = normalizeRow({ Email: "", Name: "Bob", Company: "", Notes: "reach me at bob@acme.io", Skip: "" }, { ...mapping }, 3);
    expect(r.email).toBe("bob@acme.io");
    expect(r.flags).toContain("email_extracted");
    expect(r.flags).toContain("missing_company");
  });

  it("flags invalid and missing emails", () => {
    expect(normalizeRow({ Email: "not-an-email", Name: "", Company: "", Notes: "", Skip: "" }, { ...mapping }, 4).flags).toContain("invalid_email");
    expect(normalizeRow({ Email: "", Name: "", Company: "", Notes: "", Skip: "" }, { ...mapping }, 5).flags).toContain("missing_email");
  });

  it("detects duplicates within the file (first occurrence wins)", () => {
    const rows = normalizeRows(
      [
        { Email: "ana@acme.io", Name: "Ana", Company: "A", Notes: "", Skip: "" },
        { Email: "ANA@acme.io", Name: "Ana 2", Company: "A", Notes: "", Skip: "" },
      ],
      { ...mapping },
    );
    expect(isImportable(rows[0])).toBe(true);
    expect(rows[1].flags).toContain("duplicate_in_file");
    expect(isImportable(rows[1])).toBe(false);
  });

  it("leaves mixed-case names alone", () => {
    expect(tidyName("McDonald")).toBe("McDonald");
    expect(tidyName("o'NEIL")).toBe("o'NEIL");
    expect(tidyName("JEAN-LUC")).toBe("Jean-Luc");
    expect(splitFullName("Mrs Mary Ann Smith")).toEqual({ first: "Mary", last: "Ann Smith" });
  });

  it("normalises websites", () => {
    expect(normalizeWebsite("Acme.io/")).toBe("https://acme.io");
    expect(normalizeWebsite("http://WWW.acme.io/team/")).toBe("http://www.acme.io/team");
    expect(normalizeWebsite("n/a")).toBe("n/a");
  });
});
