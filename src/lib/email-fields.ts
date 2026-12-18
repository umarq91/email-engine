import { parseTemplate } from "./template";

export function fieldLabel(name: string) {
  return name.charAt(0).toUpperCase() + name.slice(1).replaceAll("_", " ");
}

export function fieldToken(name: string, fallback = "") {
  return fallback ? `{{${name} | default: "${fallback}"}}` : `{{${name}}}`;
}

// Keep the original token spelling and per-occurrence defaults when editing prose.
export function displayFields(source: string) {
  const fields: { label: string; raw: string; name: string; fallback: string; start: number; offset: number }[] = [];
  let text = "";
  for (const segment of parseTemplate(source).segments) {
    if (segment.type === "text") text += segment.value;
    else {
      const label = "⟦" + fieldLabel(segment.name) + (segment.fallback ? " · " + segment.fallback : "") + "⟧";
      fields.push({ ...segment, label, fallback: segment.fallback ?? "", offset: text.length });
      text += label;
    }
  }
  return { text, fields };
}

export function changeText(source: string, next: string, caret: number) {
  const { text, fields } = displayFields(source);
  let left = 0;
  while (left < caret && left < text.length && text[left] === next[left]) left++;
  let end = text.length;
  let right = next.length;
  while (right > caret && end > left && text[end - 1] === next[right - 1]) {
    end--;
    right--;
  }
  function rawIndex(index: number, after: boolean) {
    let delta = 0;
    for (const field of fields) {
      if (index <= field.offset) break;
      if (index < field.offset + field.label.length) return field.start + (after ? field.raw.length : 0);
      delta += field.raw.length - field.label.length;
    }
    return index + delta;
  }
  // Treat fields as a single unit. Typing inside one inserts after it.
  const inserted = next.slice(left, right).replace(
    /⟦([A-Za-z][a-z0-9 ]*)(?: · ([^"{}⟦⟧]*))?⟧/g,
    (_, label: string, fallback?: string) => fieldToken(label.toLowerCase().replaceAll(" ", "_"), fallback),
  );
  const prefix = source.slice(0, rawIndex(left, left === end)) + inserted;
  return { value: prefix + source.slice(rawIndex(end, true)), caret: displayFields(prefix).text.length };
}

/** Replace just the chosen occurrence, even when a field appears several times. */
export function replaceField(source: string, field: ReturnType<typeof displayFields>["fields"][number], token: string) {
  const prefix = source.slice(0, field.start) + token;
  return {
    value: prefix + source.slice(field.start + field.raw.length),
    caret: field.offset + displayFields(token).text.length,
  };
}
