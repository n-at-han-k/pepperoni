import type { Envelope, Exception, Pickle } from "@cucumber/messages";
import type {
  IExternalRuntimeFactory,
  IExternalRuntimeParams,
} from "@cucumber/cucumber/api";
import { astLines, pickleKey } from "./pickles.ts";
import { type Child, parseJson } from "./process.ts";

/**
 * Runtime for runners that already write Cucumber Messages as NDJSON on stdout
 * (cucumber-ruby, cucumber-js: `--format message`).
 *
 * The child parses the features itself, so its pickle ids differ from ours.
 * Its pickles are matched to ours by file + line, and every id that refers to
 * a pickle or to the test run is rewritten before the envelope is re-emitted.
 */
export function messagesRuntime(
  root: string,
  start: (params: IExternalRuntimeParams) => Child,
): IExternalRuntimeFactory {
  return {
    async create(params) {
      const { eventBroadcaster, testRunStartedId, sourcedPickles } = params;
      const emit = (envelope: Envelope) => eventBroadcaster.emit("envelope", envelope);

      const ours = new Map<string, Pickle>();
      for (const { pickle, gherkinDocument } of sourcedPickles) {
        ours.set(pickleKey(root, pickle, astLines(gherkinDocument)), pickle);
      }

      // child id -> our id
      const pickleIds = new Map<string, string>();
      const stepIds = new Map<string, string>();
      const theirLines = new Map<string, Map<string, number>>();
      // child ids of test cases / attempts for pickles we didn't ask for
      const ignored = new Set<string>();
      let finished: { success: boolean; exception?: Exception } | undefined;

      const translate = (e: Envelope): Envelope | undefined => {
        if (e.meta || e.source || e.parseError) return e;
        if (e.testRunStarted) return;
        if (e.gherkinDocument) {
          theirLines.set(e.gherkinDocument.uri!, astLines(e.gherkinDocument));
          return;
        }
        if (e.pickle) {
          const lines = theirLines.get(e.pickle.uri) ?? new Map();
          const mine = ours.get(pickleKey(root, e.pickle, lines));
          if (mine) {
            pickleIds.set(e.pickle.id, mine.id);
            e.pickle.steps.forEach((s, i) => mine.steps[i] && stepIds.set(s.id, mine.steps[i].id));
          }
          return;
        }
        if (e.testRunFinished) {
          finished = {
            success: e.testRunFinished.success,
            exception: e.testRunFinished.exception ??
              (!e.testRunFinished.success && e.testRunFinished.message
                ? { type: "Error", message: e.testRunFinished.message }
                : undefined),
          };
          return;
        }
        if (e.testCase) {
          const pickleId = pickleIds.get(e.testCase.pickleId);
          if (!pickleId) return void ignored.add(e.testCase.id);
          e.testCase.pickleId = pickleId;
          e.testCase.testRunStartedId = testRunStartedId;
          for (const step of e.testCase.testSteps) {
            if (step.pickleStepId) step.pickleStepId = stepIds.get(step.pickleStepId);
          }
          return e;
        }
        if (e.testCaseStarted) {
          if (ignored.has(e.testCaseStarted.testCaseId)) {
            return void ignored.add(e.testCaseStarted.id);
          }
          return e;
        }
        const startedId = e.testStepStarted?.testCaseStartedId ??
          e.testStepFinished?.testCaseStartedId ??
          e.testCaseFinished?.testCaseStartedId ??
          e.attachment?.testCaseStartedId;
        if (startedId && ignored.has(startedId)) return;
        if (e.attachment?.testRunStartedId) e.attachment.testRunStartedId = testRunStartedId;
        if (e.testRunHookStarted) e.testRunHookStarted.testRunStartedId = testRunStartedId;
        if (e.suggestion) {
          const id = stepIds.get(e.suggestion.pickleStepId);
          if (!id) return;
          e.suggestion.pickleStepId = id;
        }
        return e;
      };

      const child = start(params);
      const pump = async (until?: (e: Envelope) => boolean) => {
        while (true) {
          const next = await child.lines.next();
          if (next.done) return;
          const envelope = parseJson<Envelope>(next.value);
          if (!envelope) continue;
          const stop = until?.(envelope);
          const translated = translate(envelope);
          if (translated) emit(translated);
          if (stop) return;
        }
      };

      // stepDefinition/hook/parameterType envelopes come before testRunStarted
      await pump((e) => Boolean(e.testRunStarted));

      return {
        async run() {
          await pump();
          const status = await child.status;
          if (finished) return finished;
          return {
            success: false,
            exception: {
              type: "ProcessExited",
              message: `exited with code ${status.code}\n${child.stderr()}`,
            },
          };
        },
      };
    },
  };
}
