import { javascript } from "./javascript.ts";
import type { Language } from "./types.ts";

/** TypeScript/TSX cucumber-js projects use the same config and runner as JavaScript. */
export const typescript: Language = {
  findConfig: javascript.findConfig,
  loadConfiguration: javascript.loadConfiguration,
  runtime: javascript.runtime,
};
