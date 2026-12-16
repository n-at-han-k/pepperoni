/// <reference lib="dom" />
import { hydrateRoot } from "react-dom/client";
import { TestList } from "./tests.tsx";
import type { TestView } from "./types.ts";

const data = JSON.parse(document.getElementById("test-data")!.textContent!) as TestView[];
const root = document.getElementById("tree")!;

hydrateRoot(root, <TestList tests={data} />);
