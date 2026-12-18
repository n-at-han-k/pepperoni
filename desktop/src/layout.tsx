import type { ReactNode } from "react";

// Layout rules follow https://owickstrom.github.io/the-monospace-web/ :
// one monospace font, --line-height as the vertical unit, whole ch for
// horizontal sizes, --border-thickness borders, square controls.
const STYLES = `
  :root {
    color-scheme: light dark;
    --font-family: monospace;
    --border-thickness: 2px;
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
    --gh-given-fg: #5f7d63;
    --gh-when-fg: #5f7386;
    --gh-then-fg: #8f6f4e;
    --gh-and-fg: #909090;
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
      --gh-given-fg: #74967c;
      --gh-when-fg: #8198ad;
      --gh-then-fg: #a98a68;
      --gh-and-fg: #8f8f8f;
    }
  }
  * { box-sizing: border-box; }
  html { color-scheme: light dark; }
  body { font-family: var(--font-family); font-size: 14px; line-height: 2ch; margin: 0; background: var(--bg); color: var(--fg); }
  /* Header rows fixed; only the tree (last row) scrolls. */
  #tree { display: grid; grid-template-rows: auto auto 1fr; height: 100dvh; }
  .forest-wrap { position: relative; min-height: 0; display: flex; flex-direction: column; }
  .scroll-top-button { position: absolute; top: 1ch; left: 50%; transform: translateX(-50%); z-index: 1; border: var(--border-thickness) solid var(--button-border); background: var(--button-bg); color: var(--button-fg); padding: calc(1ch - var(--border-thickness)) calc(2ch - var(--border-thickness)); font: inherit; cursor: pointer; }
  .scroll-top-button:hover { background: var(--button-hover); }
  .forest { overflow-y: auto; min-height: 0; flex: 1; }
  h1 { font-size: inherit; line-height: 2ch; margin: 0; padding: 2ch 2ch 0; }
  h2 { margin-bottom: 2ch; }
  .uri { color: var(--muted); font-size: 1.5ch; margin-left: 1ch; font-weight: normal; }
  .test { margin: 2ch 0 4ch; }
  .name { font-weight: 600; }
  .line { color: var(--muted); margin-left: 1ch; }
  .tag { background: var(--tag-bg); color: var(--tag-fg); padding: 0 1ch; margin-left: 1ch; }
  .run-status { display: inline-flex; align-items: center; gap: 0; font-weight: 600; text-transform: uppercase; }
  .run-status.status-passed { color: var(--passed-fg); }
  .run-status.status-failed, .run-status.status-errored { color: var(--failed-fg); }
  .run-status.status-running { color: var(--muted); }
  .run-status.status-idle, .run-status.status-stopped { color: var(--skipped-fg); }
  .status-icon { display: inline-block; width: 1.3ch; margin-right: 0.3ch; text-align: center; font-weight: 700; font-size: 2.2ch; line-height: 1; flex: none; }
  .status-icon.status-passed { color: var(--passed-fg); }
  .status-icon.status-failed, .status-icon.status-undefined, .status-icon.status-ambiguous, .status-icon.status-unknown, .status-icon.status-errored { color: var(--failed-fg); }
  .status-icon.status-running { color: var(--muted); }
  .spinner { display: inline-block; width: 1.1ch; height: 1.1ch; border: var(--border-thickness) solid currentColor; border-top-color: transparent; border-radius: 50%; animation: spinner-spin 0.8s linear infinite; vertical-align: baseline; }
  @keyframes spinner-spin { to { transform: rotate(360deg); } }
  @media screen and (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
  .status-icon.status-skipped, .status-icon.status-pending, .status-icon.status-idle, .status-icon.status-stopped { color: var(--skipped-fg); }
  .message { color: var(--error-fg); font-size: 1.5ch; margin-left: 1ch; white-space: pre-wrap; }
  .node-label { display: block; width: 100%; }
  .node-label:not(.step-label) { font-weight: 700; }
  .step-label { color: var(--muted); padding-left: 3ch; }
  .node-line { display: block; }
  .error-message { display: block; width: 100%; margin: 1ch 0 0; padding: 1ch 1ch; background: var(--error-bg); color: var(--error-fg); font-size: 1.5ch; border-left: 4px solid var(--error-border); line-height: 2ch; white-space: pre-wrap; overflow-wrap: anywhere; }
  .toolbar { display: flex; align-items: center; gap: 1ch; padding: 1ch 2ch 2ch; flex-wrap: wrap; }
  .summary { color: var(--muted); }
  .run-status-button { background: none; border: none; padding: 0; font: inherit; cursor: pointer; }
  .run-status-button:hover { text-decoration: underline; }
  .row-flash { outline: 2px solid transparent; animation: row-flash 1.6s ease-out; }
  @keyframes row-flash { from { outline-color: var(--focus-color); } to { outline-color: transparent; } }
  .toggle { display: inline-flex; align-items: center; gap: 1ch; cursor: pointer; color: var(--muted); }
  .toggle input { position: absolute; opacity: 0; width: 0; height: 0; }
  .toggle .slider { position: relative; width: 4ch; height: 2ch; border-radius: 1ch; background: var(--button-bg); border: var(--border-thickness) solid var(--button-border); transition: background 0.15s; flex: none; }
  .toggle .slider::after { content: ""; position: absolute; top: 50%; left: 0.25ch; width: 1.5ch; height: 1.5ch; border-radius: 50%; background: var(--button-fg); transition: transform 0.15s; transform: translateY(-50%); }
  .toggle input:checked + .slider { background: var(--primary-bg); }
  .toggle input:checked + .slider::after { transform: translateX(2ch) translateY(-50%); background: var(--primary-fg); }
  .toggle input:focus-visible + .slider { outline: var(--border-thickness) solid var(--primary-bg); }
  .run-button { border: var(--border-thickness) solid var(--button-border); background: var(--button-bg); cursor: pointer; padding: calc(1ch - var(--border-thickness)) calc(1ch - var(--border-thickness)); font: inherit; color: var(--button-fg); }
  .run-button:hover:not(:disabled) { background: var(--button-hover); }
  .run-button:disabled { opacity: 0.4; cursor: default; }
  .run-button.primary { background: var(--primary-bg); border-color: var(--primary-bg); color: var(--primary-fg); }
  .run-button.primary:hover:not(:disabled) { filter: brightness(0.92); }
  .run-button.stop { color: var(--failed-fg); }
  .run-button[aria-label^="Run"] { margin-left: 1ch; padding: 0 1ch; vertical-align: baseline; }
  .run-button.open-button { margin-left: 1ch; padding: 0 1ch; vertical-align: baseline; display: none; }
  .tree-label:hover .open-button { display: inline-block; }
  .tree-label .run-button { border: 1px solid var(--button-border); padding: 0 1ch; font-size: 1.5ch; line-height: 1; }
  .forest-wrap.is-running .run-button { display: none; }
  .steps { margin: 1ch 0 0; padding-left: 3ch; }
  .steps li { padding: 0; }
  .kw { font-weight: 600; }
  /* Step keyword colours */
  .gh-given { color: var(--gh-given-fg); }
  .gh-when { color: var(--gh-when-fg); }
  .gh-then { color: var(--gh-then-fg); }
  .gh-and { color: var(--gh-and-fg); }
  pre { margin: 2ch 0; background: var(--pre-bg); color: var(--fg); padding: 1ch 1ch; }
  table { border-collapse: collapse; margin: 0 0 4ch; }
  td, th { border: var(--border-thickness) solid var(--border); padding: calc(1ch - var(--border-thickness)) calc(1ch - var(--border-thickness)); line-height: 2ch; vertical-align: top; text-align: left; }

  /* Tree */
  .tree {
    --hover-radius: 0;
    width: 100%;
  }
  .tree-item { list-style: outside none none; }
  .tree-group { margin: 0; padding: 0; list-style: outside none none; }
  .tree-label > span { display: flex; align-items: baseline; width: 100%; }
  .tree-arrow + span { flex: 1; min-width: 0; }
  .tree-label {
    cursor: default;
    line-height: 2ch;
    width: 100%;
    display: inline-block;
    outline: none;
    padding-top: 0.5ch;
    padding-bottom: 0.5ch;
  }
  .tree-label:focus { background-color: var(--focus-color); color: var(--focus-text-color); }
  .tree-label:focus .uri, .tree-label:focus .line { color: inherit; }
  .tree-label:focus .gh-given, .tree-label:focus .gh-when, .tree-label:focus .gh-then, .tree-label:focus .gh-and { color: inherit; }
  .tree-label:focus .status-icon { color: inherit; }
  .tree-label:focus .step-label { color: inherit; }
  .tree-label.tree-hover:hover:not(:focus) {
    background-color: var(--hover-color);
    border-radius: var(--hover-radius);
  }
  .tree-arrow {
    flex: none;
    margin: 0 1ch 0 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1ch;
    height: 2ch;
    color: var(--arrow-color);
    vertical-align: baseline;
  }
  .tree-arrow::before { content: "▸"; font-size: 2ch; line-height: 1; }
  .tree-arrow.tree-open { transform: rotateZ(90deg); }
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
