import path from "node:path";
import type { Language } from "./types.ts";
import { existingDirectories, firstExisting, sourcesConfiguration } from "./support/config.ts";

const CONFIG_FILES = ["reqnroll.json", "specflow.json"];
const FEATURE_DIRS = ["features", "Features", "tests", "Tests"];

async function findCsharpConfig(root: string): Promise<string | null> {
  const exact = await firstExisting(root, CONFIG_FILES);
  if (exact) return exact;
  try {
    for await (const entry of Deno.readDir(root)) {
      if (entry.isFile && (entry.name.endsWith(".csproj") || entry.name.endsWith(".sln"))) {
        return path.join(root, entry.name);
      }
    }
  } catch {
    // no readable root
  }
  return null;
}

/** C# / Reqnroll (SpecFlow) projects. */
export const csharp: Language = {
  findConfig: findCsharpConfig,

  async loadConfiguration(root) {
    const dirs = await existingDirectories(root, FEATURE_DIRS);
    return sourcesConfiguration(root, dirs.length ? dirs : ["features"]);
  },

  runtime: () => ({
    // TODO: run `dotnet test` and translate Reqnroll/SpecFlow output into
    // Cucumber Messages envelopes.
    async create() {
      return {
        async run() {
          // TODO
          return { success: false };
        },
      };
    },
  }),
};
