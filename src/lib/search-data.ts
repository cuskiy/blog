export interface SearchEntry {
  readonly kind: "post" | "memo";
  readonly title: string;
  readonly url: string;
  readonly date: string;
  readonly dateLabel: string;
  readonly tags: readonly { readonly name: string; readonly url: string }[];
  readonly text: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalPath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !/[\\\s]/u.test(value);
}

function isSearchEntry(value: unknown): value is SearchEntry {
  return (
    isObject(value) &&
    (value.kind === "post" || value.kind === "memo") &&
    typeof value.title === "string" &&
    isLocalPath(value.url) &&
    typeof value.date === "string" &&
    typeof value.dateLabel === "string" &&
    typeof value.text === "string" &&
    Array.isArray(value.tags) &&
    value.tags.every((tag: unknown) => isObject(tag) && typeof tag.name === "string" && isLocalPath(tag.url))
  );
}

export function readSearchEntries(data: unknown): readonly SearchEntry[] {
  if (!Array.isArray(data) || !data.every(isSearchEntry)) {
    throw new Error("invalid search index");
  }
  return data;
}
