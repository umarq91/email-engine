import { describe, expect, it } from "vitest";
import { leadVariables, listVariables, normalizeVariableName, parseTemplate, personalize, renderTemplate, requiredVariables } from "@/lib/template";

describe("renderTemplate", () => {
  it("replaces variables with values", () => {
    const r = renderTemplate("Hi {{first_name}} at {{company}}!", { first_name: "Ana", company: "Acme" });
    expect(r.output).toBe("Hi Ana at Acme!");
    expect(r.missing).toEqual([]);
    expect(r.used).toEqual(["first_name", "company"]);
  });

  it("uses the fallback only when the value is empty", () => {
    const tpl = 'Hi {{first_name | default: "there"}},';
    expect(renderTemplate(tpl, { first_name: "Ana" }).output).toBe("Hi Ana,");
    expect(renderTemplate(tpl, { first_name: "" }).output).toBe("Hi there,");
    expect(renderTemplate(tpl, { first_name: "   " }).output).toBe("Hi there,");
    expect(renderTemplate(tpl, {}).output).toBe("Hi there,");
    expect(renderTemplate(tpl, {}).missing).toEqual([]);
  });

  it("accepts single quotes, extra spaces and an empty fallback", () => {
    expect(renderTemplate("{{  company|default:'your team'  }}", {}).output).toBe("your team");
    expect(renderTemplate('A{{ x | default: "" }}B', {}).output).toBe("AB");
  });

  it("reports missing variables once, in order", () => {
    const r = renderTemplate("{{a}} {{b}} {{a}}", {});
    expect(r.missing).toEqual(["a", "b"]);
    expect(r.output).toBe("  ");
  });

  it("normalises variable names", () => {
    expect(normalizeVariableName(" First Name ")).toBe("first_name");
    expect(normalizeVariableName("job-title")).toBe("job_title");
    expect(renderTemplate("{{First Name}}", { first_name: "Ana" }).output).toBe("Ana");
  });

  it("escapes only substituted values when asked", () => {
    const r = renderTemplate("<b>{{company}}</b>", { company: "A&B <Co>" }, { escape: (v) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") });
    expect(r.output).toBe("<b>A&amp;B &lt;Co&gt;</b>");
  });

  it("does not evaluate anything: values containing braces stay literal", () => {
    expect(renderTemplate("{{x}}", { x: "{{secret}}" }).output).toBe("{{secret}}");
  });

  it("detects syntax errors and leaves the source untouched", () => {
    expect(parseTemplate("Hi {{first_name").errors[0].message).toMatch(/Unclosed/);
    expect(parseTemplate("{{name | upper}}").errors[0].message).toMatch(/Unknown filter/);
    expect(parseTemplate("{{name | default}}").errors[0].message).toMatch(/quoted value/);
    expect(parseTemplate("{{ }}").errors.length).toBe(1);
    const r = renderTemplate("Hi {{first_name", { first_name: "Ana" });
    expect(r.errors.length).toBe(1);
    expect(r.output).toBe("Hi {{first_name");
  });

  it("lists used and required variables", () => {
    const src = 'Hi {{first_name | default: "there"}} from {{company}} / {{Company}}';
    expect(listVariables(src)).toEqual(["first_name", "company"]);
    expect(requiredVariables(src)).toEqual(["company"]);
  });
});

describe("personalize", () => {
  const lead = {
    email: "ana@acme.io",
    firstName: "Ana",
    lastName: "Silva",
    fullName: null,
    company: "Acme",
    website: null,
    jobTitle: "CTO",
    customFields: { "Favourite Product": "Rockets", company: "IGNORED" },
  };

  it("exposes standard and custom fields, standard fields winning", () => {
    const v = leadVariables(lead);
    expect(v.full_name).toBe("Ana Silva");
    expect(v.favourite_product).toBe("Rockets");
    expect(v.company).toBe("Acme");
  });

  it("renders subject and body deterministically", () => {
    const t = { subject: "  {{company}}\n and   {{favourite_product}} ", body: "Hi {{first_name}}, {{website}}" };
    const a = personalize(t, lead);
    const b = personalize(t, lead);
    expect(a).toEqual(b);
    expect(a.subject).toBe("Acme and Rockets");
    expect(a.body).toBe("Hi Ana, ");
    expect(a.missing).toEqual(["website"]);
  });
});
