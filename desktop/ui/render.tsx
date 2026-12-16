import { renderToStaticMarkup } from "react-dom/server";
import { Page } from "./page.tsx";
import type { TestView } from "./types.ts";

/** Render the tests page to a complete HTML document. */
export function renderPage(tests: TestView[]): string {
  return "<!doctype html>" + renderToStaticMarkup(<Page tests={tests} />);
}
