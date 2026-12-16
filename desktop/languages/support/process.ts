export interface Child {
  /** stdout, line by line. */
  lines: AsyncIterator<string>;
  /** Last lines of stderr, for error reporting. */
  stderr(): string;
  status: Promise<Deno.CommandStatus>;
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
    signal,
  }).spawn();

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
  let buffer = "";
  for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop()!;
    yield* lines;
  }
  if (buffer) yield buffer;
}
