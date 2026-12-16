/// <reference lib="dom" />
import { hydrateRoot } from "react-dom/client";
import { TestList } from "./tests.tsx";
import type { TestView } from "./types.ts";
import { createRunStore } from "./run_store.ts";
import { connectRunEvents } from "./run_events.ts";

const data = JSON.parse(document.getElementById("test-data")!.textContent!) as TestView[];
const root = document.getElementById("tree")!;

const store = createRunStore();
const disconnect = connectRunEvents(store);
window.addEventListener("pagehide", disconnect, { once: true });

hydrateRoot(root, <TestList tests={data} store={store} />);
