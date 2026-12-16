export interface Child {
  /** stdout, line by line. */
  lines: AsyncIterator<string>;
  /** Last lines of stderr, for error reporting. */
  stderr(): string;
  status: Promise<Deno.CommandStatus>;
}

function descendants(pid: number): number[] {
  const out: number[] = [];
  try {
    for (const entry of Deno.readDirSync("/proc")) {
      if (!/^\d+$/.test(entry.name)) continue;
      try {
        const stat = Deno.readTextFileSync(`/proc/${entry.name}/stat`);
        const close = stat.lastIndexOf(")");
        if (close < 0) continue;
        const rest = stat.slice(close + 2).trim().split(/\s+/);
        const ppid = Number(rest[1]); // 0: state, 1: ppid
        if (ppid === pid) {
          const child = Number(entry.name);
          out.push(child, ...descendants(child));
        }
      } catch {
        // process exited mid-scan
      }
    }
  } catch {
    // no /proc
  }
  return out;
}

function killTree(pid: number) {
  if (Deno.build.os === "linux") {
    // Kill descendants first so they don't get reparented before we find them.
    for (const child of descendants(pid)) {
      try {
        Deno.kill(child, "SIGTERM");
      } catch {
        // already gone
      }
    }
  }
  try {
    Deno.kill(pid, "SIGTERM");
  } catch {
    // already gone
  }
}

/** Spawn a command whose stdout is read line by line; killed when `signal` aborts. */
export function spawn(
  cmd: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  env?: Record<string, string>,
): Child {
  const process = new Deno.Command(cmd, {
    args,
    cwd,
    env,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();

  const kill = () => killTree(process.pid);
  if (signal.aborted) kill();
  else signal.addEventListener("abort", kill, { once: true });

  const tail: string[] = [];
  const stderrDone = (async () => {
    for await (const line of readLines(process.stderr)) {
      tail.push(line);
      if (tail.length > 50) tail.shift();
    }
  })();

  const lines = readLines(process.stdout);

  return {
    lines,
    stderr: () => tail.join("\n"),
    status: process.status.then(async (status) => {
      signal.removeEventListener("abort", kill);
      await stderrDone;
      return status;
    }),
  };
}

/** Parse a line as JSON, or undefined when it isn't JSON. */
export function parseJson<T>(line: string): T | undefined {
  if (!line.startsWith("{")) return undefined;
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

async function* readLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop()!;
    yield* lines;
  }
  buffer += decoder.decode();
  if (buffer) yield buffer;
}
