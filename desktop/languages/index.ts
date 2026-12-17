import type { Language } from "./types.ts";
import { c } from "./c.ts";
import { cpp } from "./cpp.ts";
import { csharp } from "./csharp.ts";
import { dart } from "./dart.ts";
import { elixir } from "./elixir.ts";
import { go } from "./go.ts";
import { java } from "./java.ts";
import { javascript } from "./javascript.ts";
import { kotlin } from "./kotlin.ts";
import { perl } from "./perl.ts";
import { php } from "./php.ts";
import { python } from "./python.ts";
import { ruby } from "./ruby.ts";
import { rust } from "./rust.ts";
import { scala } from "./scala.ts";
import { typescript } from "./typescript.ts";

export type { Language } from "./types.ts";

export const languages: Record<string, Language> = {
  javascript,
  typescript,
  ruby,
  go,
  java,
  scala,
  kotlin,
  csharp,
  php,
  python,
  rust,
  c,
  cpp,
  dart,
  elixir,
  perl,
};
