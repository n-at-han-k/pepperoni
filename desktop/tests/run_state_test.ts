import { assert, assertEquals } from "jsr:@std/assert";
import { applyRunEvent, EMPTY_RUN_STATE, testKey } from "../src/run_state.ts";
import { createRunStore } from "../src/run_store.ts";

Deno.test("run state: reducer applies live events", () => {
  let state = applyRunEvent(EMPTY_RUN_STATE, { type: "runStarted", runId: "run-1" });
  assertEquals(state.status, "running");
  assertEquals(state.runId, "run-1");

  const key = testKey({ uri: "features/demo.feature", line: 2 });
  state = applyRunEvent(state, { type: "testStarted", key });
  assertEquals(state.tests[key].status, "running");

  state = applyRunEvent(state, {
    type: "stepFinished",
    key,
    step: 0,
    status: "passed",
    durationMs: 4,
  });
  assertEquals(state.tests[key].steps[0], {
    status: "passed",
    durationMs: 4,
    message: undefined,
  });

  state = applyRunEvent(state, {
    type: "testFinished",
    key,
    status: "failed",
    message: "boom",
  });
  assertEquals(state.tests[key].status, "failed");
  assertEquals(state.tests[key].message, "boom");
  assertEquals(state.tests[key].steps[0].status, "passed");

  state = applyRunEvent(state, { type: "runFinished", status: "failed" });
  assertEquals(state.status, "failed");
});

Deno.test("run store: RxJS pipeline notifies subscribers", () => {
  const store = createRunStore();
  let notifications = 0;
  const unsubscribe = store.subscribe(() => notifications++);

  store.dispatch({ type: "runStarted", runId: "run-1" });
  store.dispatch({
    type: "testFinished",
    key: "features/demo.feature:2",
    status: "passed",
  });
  store.dispatch({ type: "snapshot", state: EMPTY_RUN_STATE });

  assert(notifications >= 3);
  assertEquals(store.getSnapshot().status, "idle");
  unsubscribe();
});
