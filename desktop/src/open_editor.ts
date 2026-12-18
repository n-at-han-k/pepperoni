import launchEditor from "launch-editor";

export function openInEditor(absolutePath: string, line?: number, column?: number): boolean {
  const target = line === undefined
    ? absolutePath
    : `${absolutePath}:${line}${column === undefined ? "" : `:${column}`}`;
  try {
    launchEditor(target);
    return true;
  } catch {
    return false;
  }
}
