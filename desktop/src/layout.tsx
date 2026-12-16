import type { ReactNode } from "react";

const STYLES = `
  body { font-family: system-ui, sans-serif; margin: 2rem; }
  h2 { margin-bottom: 0.25rem; }
  .uri { color: #666; font-size: 0.8em; margin-left: 0.5rem; font-weight: normal; }
  .test { margin: 0.75rem 0 1.25rem; }
  .name { font-weight: 600; }
  .line { color: #666; font-size: 0.85em; margin-left: 0.5rem; }
  .tag { background: #eef; border-radius: 3px; padding: 0 0.35rem; margin-left: 0.35rem; font-size: 0.8em; }
  .status { margin-left: 0.5rem; border-radius: 3px; padding: 0 0.35rem; font-size: 0.75em; font-weight: 600; text-transform: uppercase; background: #eee; color: #444; }
  .status-passed { background: #e3f6e8; color: #176c33; }
  .status-failed, .status-undefined, .status-ambiguous, .status-errored { background: #fde8e8; color: #b42318; }
  .status-running { background: #e6f0ff; color: #175cd3; }
  .status-skipped, .status-pending, .status-stopped { background: #f2f2f2; color: #666; }
  .message { color: #b42318; font-size: 0.85em; margin-left: 0.5rem; white-space: pre-wrap; }
  .node-label { display: block; width: 100%; box-sizing: border-box; }
  .node-line { display: block; }
  .error-message { display: block; width: 100%; box-sizing: border-box; margin: 0.3rem 0 0.15rem; padding: 0.4rem 0.6rem; background: #fde8e8; color: #b42318; border-left: 3px solid #b42318; border-radius: 3px; font-size: 0.85em; line-height: 1.35; white-space: pre-wrap; overflow-wrap: anywhere; }
  .toolbar { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; flex-wrap: wrap; }
  .summary { color: #444; font-size: 0.85em; }
  .run-button { border: 1px solid #ccc; background: #fff; border-radius: 3px; cursor: pointer; padding: 0.1rem 0.45rem; font: inherit; color: #333; }
  .run-button:hover:not(:disabled) { background: #f0f0f0; }
  .run-button:disabled { opacity: 0.4; cursor: default; }
  .run-button.primary { background: #0060df; border-color: #0060df; color: #fff; }
  .run-button.primary:hover:not(:disabled) { background: #0050b8; }
  .run-button.stop { color: #b42318; }
  .run-button[aria-label^="Run"] { margin-right: 0.4rem; padding: 0 0.35rem; font-size: 0.75em; vertical-align: baseline; }
  .run-button.open-button { margin-left: 0.35rem; padding: 0 0.35rem; font-size: 0.75em; vertical-align: baseline; }
  .steps { margin: 0.3rem 0 0; padding-left: 1.5rem; }
  .steps li { padding: 0.1rem 0; }
  .kw { font-weight: 600; }
  pre { margin: 0.25rem 0; background: #f6f6f6; padding: 0.4rem 0.6rem; }
  table { border-collapse: collapse; margin: 0.25rem 0; }
  td, th { border: 1px solid #ccc; padding: 0.15rem 0.4rem; }

  /* Tree */
  .tree {
    --focus-color: #0060df;
    --focus-text-color: #fff;
    --hover-color: rgba(0, 0, 0, 0.06);
    --hover-radius: 0px;
    --arrow-color: #737373;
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
        <title>{title}</title>
        <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
