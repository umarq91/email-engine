import { expect, it } from "vitest";
import { changeText, displayFields, fieldToken, replaceField } from "@/lib/email-fields";
import { renderTemplate } from "@/lib/template";

it("shows readable labels and keeps original defaults when editing prose", () => {
  const source = 'Hi {{ first_name | default: "there" }},';
  const { text } = displayFields(source);
  expect(text).toBe("Hi ⟦First name · there⟧,");
  expect(changeText(source, text + " hello", text.length + 6).value).toBe(source + " hello");
});

it("inserts a company and places the caret after its label", () => {
  const token = fieldToken("company", "your team");
  const result = changeText("At work", "At " + token, 3 + token.length);
  expect(renderTemplate(result.value, {}).output).toBe("At your team");
  expect(renderTemplate(result.value, { company: "Northwind" }).output).toBe("At Northwind");
  expect(result.caret).toBe(displayFields(result.value).text.length);
});

it("removes a field in one backspace without damaging the next field", () => {
  const source = "{{first_name}} {{company}}";
  const text = displayFields(source).text;
  const pos = text.indexOf("⟧");
  expect(changeText(source, text.slice(0, pos) + text.slice(pos + 1), pos).value).toBe(" {{company}}");
});

it("keeps copied labels personalised when pasted into another field", () => {
  const text = displayFields(fieldToken("first_name", "there")).text;
  const pasted = changeText("", text, text.length);
  expect(renderTemplate(pasted.value, { first_name: "Sam" }).output).toBe("Sam");
});

it("keeps a field intact when typing inside its label", () => {
  const source = "{{company}}";
  const text = displayFields(source).text;
  expect(changeText(source, text.slice(0, 3) + "!" + text.slice(3), 4).value).toBe(source + "!");
});

it("changes or removes only the selected occurrence", () => {
  const source = "Hi {{first_name}}, welcome {{first_name}}!";
  const field = displayFields(source).fields[1];
  const result = replaceField(source, field, fieldToken("company", "your team"));
  expect(renderTemplate(result.value, { first_name: "Sam" }).output).toBe("Hi Sam, welcome your team!");
  expect(displayFields(result.value).text[result.caret]).toBe("!");
  expect(replaceField(source, field, "").value).toBe("Hi {{first_name}}, welcome !");
});
