import launchEditor from "launch-editor";

/** Open a file with launch-editor, which handles editor detection and line/column arguments. */
export function openInEditor(absolutePath: string, line?: number, column?: number): boolean {
  const target = line === undefined
    ? absolutePath
    : `${absolutePath}:${line}${column === undefined ? "" : `:${column}`}`;
  try {
    launchEditor(target, undefined, (file, error) => {
      if (error) console.error(`pepperoni: could not open ${file} in editor: ${error}`);
    });
    return true;
  } catch (error) {
    console.error(
      `pepperoni: could not open ${absolutePath} in editor: ${
        error instanceof Error ? error.message : error
      }`,
    );
    return false;
  }
}
