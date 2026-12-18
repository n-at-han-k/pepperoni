import {open} from "@opensrc/deno-open";

export async function openInEditor(
  absolutePath: string,
  _line?: number,
  _column?: number,
): Promise<boolean> {
  try {
    await open(absolutePath);
    return true;
  } catch {
    return false;
  }
}
