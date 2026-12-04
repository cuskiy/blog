import { createHash } from "node:crypto";

const length = 10;

// The same input always yields the same id, and the input cannot be read back out of it.
// A name and a file's bytes both work as input; which one a caller passes is its policy.
export function hashId(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex").slice(0, length);
}

export function indexFile(prefix: string): string {
  return `${prefix.replace(/^\//u, "")}index.html`;
}

export interface Route {
  readonly id: string;
  readonly url: string;
  readonly file: string;
}

// The URL and output file are derived together, whether the ID is a slug or a hash.
export function routeFromId(prefix: string, id: string): Route {
  const url = `${prefix}${id}/`;
  return { id, url, file: indexFile(url) };
}

export function route(prefix: string, name: string): Route {
  return routeFromId(prefix, hashId(name));
}

// Two entries that land on one file would overwrite each other, so the build stops. Two
// routes may share an id across prefixes: those are different addresses and different files.
export function assertDistinct(entries: readonly { readonly name: string; readonly route: Route }[]): void {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const previous = seen.get(entry.route.file);
    if (previous !== undefined) {
      throw new Error(`${JSON.stringify(previous)} and ${JSON.stringify(entry.name)} both write ${entry.route.file}`);
    }
    seen.set(entry.route.file, entry.name);
  }
}
