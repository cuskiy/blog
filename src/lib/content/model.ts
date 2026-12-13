import type { SoundFont } from "../assets.ts";
import type { Route } from "../ids.ts";

export interface Post {
  readonly slug: string;
  readonly route: Route;
  readonly title: string;
  readonly date: string;
  readonly tags: readonly string[];
  readonly summary: string;
  readonly html: string;
}

export interface Memo {
  readonly slug: string;
  readonly anchor: string;
  readonly date: string;
  readonly html: string;
}

export interface Tag {
  readonly name: string;
  readonly route: Route;
  readonly posts: readonly Post[];
}

export interface Track {
  readonly file: string;
  readonly soundFont: SoundFont;
  readonly title: string;
  readonly artist?: string;
}

export interface Page {
  readonly slug: string;
  readonly route: Route;
  readonly title: string;
  readonly html: string;
}
