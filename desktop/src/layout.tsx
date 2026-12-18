import type { ReactNode } from "react";

const STYLES = `
  :root {
    color-scheme: light dark;
    --bg: #ffffff;
    --fg: #111111;
    --muted: #666666;
    --tag-bg: #eeeeff;
    --tag-fg: #222222;
    --status-bg: #eeeeee;
    --status-fg: #444444;
    --passed-bg: #e3f6e8;
    --passed-fg: #176c33;
    --failed-bg: #fde8e8;
    --failed-fg: #b42318;
    --running-bg: #e6f0ff;
    --running-fg: #175cd3;
    --skipped-bg: #f2f2f2;
    --skipped-fg: #666666;
    --error-bg: #fde8e8;
    --error-fg: #b42318;
    --error-border: #b42318;
    --button-bg: #ffffff;
    --button-fg: #333333;
    --button-border: #cccccc;
    --button-hover: #f0f0f0;
    --primary-bg: #0060df;
    --primary-fg: #ffffff;
    --pre-bg: #f6f6f6;
    --border: #cccccc;
    --focus-color: #0060df;
    --focus-text-color: #ffffff;
    --hover-color: rgba(0, 0, 0, 0.06);
    --arrow-color: #737373;
    --gh-heading-fg: #6f42c1;
    --gh-given-fg: #176c33;
    --gh-when-fg: #175cd3;
    --gh-then-fg: #b54708;
    --gh-and-fg: #666666;
    --gh-string-fg: #0a7ea4;
    --gh-number-fg: #953448;
    --gh-param-fg: #6f42c1;
    --gh-punct-fg: #666666;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #1e1e1e;
      --fg: #e6e6e6;
      --muted: #a0a0a0;
      --tag-bg: #2c3350;
      --tag-fg: #d6dcff;
      --status-bg: #333333;
      --status-fg: #cccccc;
      --passed-bg: #173d24;
      --passed-fg: #7be09a;
      --failed-bg: #4a1d1d;
      --failed-fg: #ff8a80;
      --running-bg: #1c3357;
      --running-fg: #8ab4ff;
      --skipped-bg: #2b2b2b;
      --skipped-fg: #aaaaaa;
      --error-bg: #3a1e1e;
      --error-fg: #ff9e9e;
      --error-border: #ff6b6b;
      --button-bg: #2a2a2a;
      --button-fg: #dddddd;
      --button-border: #555555;
      --button-hover: #3a3a3a;
      --primary-bg: #3b82f6;
      --primary-fg: #ffffff;
      --pre-bg: #2a2a2a;
      --border: #555555;
      --focus-color: #3b82f6;
      --focus-text-color: #ffffff;
      --hover-color: rgba(255, 255, 255, 0.08);
      --arrow-color: #aaaaaa;
      --gh-heading-fg: #d2a8ff;
      --gh-given-fg: #7be09a;
      --gh-when-fg: #8ab4ff;
      --gh-then-fg: #ffb86b;
      --gh-and-fg: #a0a0a0;
      --gh-string-fg: #7dd3fc;
      --gh-number-fg: #ff9e9e;
      --gh-param-fg: #d2a8ff;
      --gh-punct-fg: #a0a0a0;
    }
  }
  html { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; margin: 2rem; background: var(--bg); color: var(--fg); }
  h2 { margin-bottom: 0.25rem; }
  .uri { color: var(--muted); font-size: 0.8em; margin-left: 0.5rem; font-weight: normal; }
  .test { margin: 0.75rem 0 1.25rem; }
  .name { font-weight: 600; }
  .line { color: var(--muted); font-size: 0.85em; margin-left: 0.5rem; }
  .tag { background: var(--tag-bg); color: var(--tag-fg); border-radius: 3px; padding: 0 0.35rem; margin-left: 0.35rem; font-size: 0.8em; }
  .status { margin-left: 0.5rem; border-radius: 3px; padding: 0 0.35rem; font-size: 0.75em; font-weight: 600; text-transform: uppercase; background: var(--status-bg); color: var(--status-fg); }
  .status-passed { background: var(--passed-bg); color: var(--passed-fg); }
  .status-failed, .status-undefined, .status-ambiguous, .status-errored { background: var(--failed-bg); color: var(--failed-fg); }
  .status-running { background: var(--running-bg); color: var(--running-fg); }
  .status-skipped, .status-pending, .status-stopped { background: var(--skipped-bg); color: var(--skipped-fg); }
  .message { color: var(--error-fg); font-size: 0.85em; margin-left: 0.5rem; white-space: pre-wrap; }
  .node-label { display: block; width: 100%; box-sizing: border-box; }
  .node-line { display: block; }
  .error-message { display: block; width: 100%; box-sizing: border-box; margin: 0.3rem 0 0.15rem; padding: 0.4rem 0.6rem; background: var(--error-bg); color: var(--error-fg); border-left: 3px solid var(--error-border); border-radius: 3px; font-size: 0.85em; line-height: 1.35; white-space: pre-wrap; overflow-wrap: anywhere; }
  .toolbar { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; flex-wrap: wrap; }
  .summary { color: var(--muted); font-size: 0.85em; }
  .toggle { display: inline-flex; align-items: center; gap: 0.35rem; cursor: pointer; font-size: 0.85em; color: var(--muted); }
  .toggle input { position: absolute; opacity: 0; width: 0; height: 0; }
  .toggle .slider { position: relative; width: 2rem; height: 1rem; border-radius: 1rem; background: var(--button-bg); border: 1px solid var(--button-border); transition: background 0.15s; flex: none; }
  .toggle .slider::after { content: ""; position: absolute; top: 1px; left: 1px; width: 0.8rem; height: 0.8rem; border-radius: 50%; background: var(--button-fg); transition: transform 0.15s; }
  .toggle input:checked + .slider { background: var(--primary-bg); }
  .toggle input:checked + .slider::after { transform: translateX(1rem); background: var(--primary-fg); }
  .toggle input:focus-visible + .slider { outline: 2px solid var(--primary-bg); outline-offset: 1px; }
  .run-button { border: 1px solid var(--button-border); background: var(--button-bg); border-radius: 3px; cursor: pointer; padding: 0.1rem 0.45rem; font: inherit; color: var(--button-fg); }
  .run-button:hover:not(:disabled) { background: var(--button-hover); }
  .run-button:disabled { opacity: 0.4; cursor: default; }
  .run-button.primary { background: var(--primary-bg); border-color: var(--primary-bg); color: var(--primary-fg); }
  .run-button.primary:hover:not(:disabled) { filter: brightness(0.92); }
  .run-button.stop { color: var(--failed-fg); }
  .run-button[aria-label^="Run"] { margin-left: 0.35rem; padding: 0 0.35rem; font-size: 0.75em; vertical-align: baseline; }
  .run-button.open-button { margin-left: 0.35rem; padding: 0 0.35rem; font-size: 0.75em; vertical-align: baseline; }
  .steps { margin: 0.3rem 0 0; padding-left: 1.5rem; }
  .steps li { padding: 0.1rem 0; }
  .kw { font-weight: 600; }
  /* Gherkin syntax highlighting */
  .gh-kw-heading { color: var(--gh-heading-fg); }
  .gh-kw-given { color: var(--gh-given-fg); }
  .gh-kw-when { color: var(--gh-when-fg); }
  .gh-kw-then { color: var(--gh-then-fg); }
  .gh-kw-and { color: var(--gh-and-fg); font-style: italic; }
  .gh-string { color: var(--gh-string-fg); }
  .gh-number { color: var(--gh-number-fg); }
  .gh-param { color: var(--gh-param-fg); font-style: italic; }
  .gh-punct { color: var(--gh-punct-fg); }
  pre { margin: 0.25rem 0; background: var(--pre-bg); color: var(--fg); padding: 0.4rem 0.6rem; }
  table { border-collapse: collapse; margin: 0.25rem 0; }
  td, th { border: 1px solid var(--border); padding: 0.15rem 0.4rem; }

  /* Tree */
  .tree {
    --hover-radius: 0px;
    width: 100%;
    font-family: Menlo, monospace;
  }
  .tree-item { list-style: outside none none; }
  .tree-group { margin: 0; padding: 0; list-style: outside none none; }
  .tree-label > span { display: flex; align-items: baseline; width: 100%; }
  .tree-arrow + span { flex: 1; min-width: 0; }
  .tree-label {
    cursor: default;
    line-height: 1.5;
    width: 100%;
    display: inline-block;
    outline: none;
    padding-left: 5px;
  }
  .tree-label:focus { background-color: var(--focus-color); color: var(--focus-text-color); }
  .tree-label:focus .uri, .tree-label:focus .line { color: inherit; }
  .tree-label:focus .gh-kw, .tree-label:focus .gh-string, .tree-label:focus .gh-number, .tree-label:focus .gh-param { color: inherit; }
  .tree-label.tree-hover:hover:not(:focus) {
    background-color: var(--hover-color);
    border-radius: var(--hover-radius);
  }
  .tree-arrow {
    flex: none;
    margin: 0 0.7em 0 0.1em;
    display: inline-block;
    width: 0;
    height: 0;
    border-style: solid;
    border-width: 0.4em 0 0.4em 0.4em;
    border-color: transparent transparent transparent var(--arrow-color);
    vertical-align: baseline;
  }
  .tree-arrow.tree-open { transform: rotateZ(90deg); bottom: -0.05em; }
  @media screen and (prefers-reduced-motion: reduce) {
    .tree-arrow { transition: none; }
  }
`;

/** The page shell: doctype-level document around any content. */
export function Layout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="color-scheme" content="light dark" />
        <title>{title}</title>
        <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
