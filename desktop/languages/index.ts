import type { Language } from "./types.ts";
import { go } from "./go.ts";
import { javascript } from "./javascript.ts";
import { ruby } from "./ruby.ts";

export type { Language } from "./types.ts";

export const languages: Record<string, Language> = { javascript, ruby, go };
