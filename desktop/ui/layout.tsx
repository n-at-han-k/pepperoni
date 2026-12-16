import type { ReactNode } from "react";

const STYLES = `
  body { font-family: system-ui, sans-serif; margin: 2rem; }
  h2 { margin-bottom: 0.25rem; }
  .uri { color: #666; font-size: 0.8em; margin-left: 0.5rem; font-weight: normal; }
  .test { margin: 0.75rem 0 1.25rem; }
  .name { font-weight: 600; }
  .line { color: #666; font-size: 0.85em; margin-left: 0.5rem; }
  .tag { background: #eef; border-radius: 3px; padding: 0 0.35rem; margin-left: 0.35rem; font-size: 0.8em; }
  .steps { margin: 0.3rem 0 0; padding-left: 1.5rem; }
  .steps li { padding: 0.1rem 0; }
  .kw { font-weight: 600; }
  pre { margin: 0.25rem 0; background: #f6f6f6; padding: 0.4rem 0.6rem; }
  table { border-collapse: collapse; margin: 0.25rem 0; }
  td, th { border: 1px solid #ccc; padding: 0.15rem 0.4rem; }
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
