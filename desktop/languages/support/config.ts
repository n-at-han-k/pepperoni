import { loadConfiguration } from "@cucumber/cucumber/api";
import type { IRunConfiguration } from "@cucumber/cucumber/api";
import path from "node:path";

/** First of `names` that exists in `root`, as an absolute path. */
export async function firstExisting(root: string, names: string[]): Promise<string | null> {
  for (const name of names) {
    const file = path.join(root, name);
    try {
      if ((await Deno.stat(file)).isFile) return file;
    } catch {
      // not there
    }
  }
  return null;
}

/** Existing directories from `candidates`, relative to `root`. */
export async function existingDirectories(
  root: string,
  candidates: readonly string[],
): Promise<string[]> {
  const dirs: string[] = [];
  for (const candidate of candidates) {
    try {
      const stat = await Deno.stat(path.join(root, candidate));
      if (stat.isDirectory) dirs.push(candidate);
    } catch {
      // not there
    }
  }
  return dirs;
}

/** cucumber-js configuration for features found at `paths`, without reading a config file. */
export async function sourcesConfiguration(
  root: string,
  paths: string[],
  tags = "",
): Promise<IRunConfiguration> {
  const { runConfiguration } = await loadConfiguration(
    { file: false, provided: { paths, tags } },
    { cwd: root },
  );
  return runConfiguration;
}
