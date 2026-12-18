/// <reference lib="dom" />
import { hydrateRoot } from "react-dom/client";
import { TestList } from "./tests.tsx";
import type { TestView } from "./types.ts";
import { createRunStore } from "./run_store.ts";
import { createTestStore } from "./test_store.ts";
import { createSettingsStore } from "./settings_store.ts";
import { connectRunEvents } from "./run_events.ts";
import { createRunControls } from "./run_controls.ts";

const data = JSON.parse(document.getElementById("test-data")!.textContent!) as TestView[];
const root = document.getElementById("tree")!;

const store = createRunStore();
const testStore = createTestStore(data);
const settingsStore = createSettingsStore();
const disconnect = connectRunEvents(store, testStore);
const controls = createRunControls();
window.addEventListener("pagehide", () => {
  disconnect();
  controls.dispose();
}, { once: true });

hydrateRoot(
  root,
  <TestList tests={data} testStore={testStore} store={store} settingsStore={settingsStore} controls={controls} />,
);
