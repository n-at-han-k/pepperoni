/**
 * Expectations for the standalone projects in desktop/demo.
 *
 * `native` describes what each project's own flake app should report when run
 * with `nix run ./demo/<language>`.
 *
 * `adapter` describes what Pepperoni's language adapter must discover and
 * translate from the project. Every demo language requires an adapter and a
 * runtime expectation so unimplemented adapters fail the tests.
 */
export interface NativeExpectation {
  exit: "zero" | "nonzero";
  includes: readonly string[];
}

export interface DefinitionExpectation {
  uri: string;
  line: number;
}

export interface AdapterRuntimeExpectation {
  /** Commands to prepare dependencies in a temporary copy, run in the demo's devShell. */
  setup?: readonly (readonly [string, ...string[]])[];
  success: boolean;
  cases: number;
  stepStatuses: Readonly<Record<string, number>>;
  /** Text that should appear in translated step failure messages. */
  includes?: readonly string[];
  /**
   * Expectation for running only the first listed scenario, submitted to
   * the adapter through the same selection API (`paths: [uri:line]`) as a
   * single-test run in the UI. Every adapter receives the same contract:
   * execute exactly the submitted tests, no more, no fewer.
   */
  selected?: SelectedExpectation;
}

export interface SelectedExpectation {
  success: boolean;
  stepStatuses: Readonly<Record<string, number>>;
}

export interface AdapterExpectation {
  config: string;
  paths: readonly string[];
  scenarios: number;
  definitions: Readonly<Record<string, DefinitionExpectation>>;
  run: AdapterRuntimeExpectation;
}

export interface DemoCase {
  language: string;
  native: NativeExpectation;
  adapter: AdapterExpectation;
}

const fileManagerDefinitions = (
  uri: string,
  whenLine: number,
  thenLine: number,
): Record<string, DefinitionExpectation> => ({
  "I ...": { uri, line: whenLine },
  "...": { uri, line: thenLine },
});

export const DEMO_CASES: readonly DemoCase[] = [
  {
    language: "c",
    native: {
      exit: "zero",
      includes: ["5 scenarios, 10 steps passed"],
    },
    adapter: {
      config: "Makefile",
      paths: ["features"],
      scenarios: 5,
      definitions: {},
      run: {
        success: true,
        cases: 5,
        stepStatuses: { PASSED: 10 },
        selected: { success: true, stepStatuses: { PASSED: 2 } },
      },
    },
  },
  {
    language: "cpp",
    native: {
      exit: "zero",
      includes: ["5 scenarios, 10 steps passed"],
    },
    adapter: {
      config: "CMakeLists.txt",
      paths: ["features"],
      scenarios: 5,
      definitions: {},
      run: {
        success: true,
        cases: 5,
        stepStatuses: { PASSED: 10 },
        selected: { success: true, stepStatuses: { PASSED: 2 } },
      },
    },
  },
  {
    language: "csharp",
    native: {
      exit: "zero",
      includes: ["Skipped IWantToCreateAFile", "Pepperoni.Cucumber.dll (net10.0)"],
    },
    adapter: {
      config: "Pepperoni.Cucumber.csproj",
      paths: ["Features"],
      scenarios: 5,
      definitions: fileManagerDefinitions("Steps.cs", 8, 14),
      run: {
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
        includes: ["not implemented"],
      },
    },
  },
  {
    language: "dart",
    native: {
      exit: "nonzero",
      includes: ["5 scenarios (5 failed)", "UnimplementedError"],
    },
    adapter: {
      config: "pubspec.yaml",
      paths: ["features"],
      scenarios: 5,
      definitions: {},
      run: {
        setup: [["dart", "pub", "get"]],
        success: false,
        cases: 5,
        stepStatuses: { FAILED: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { FAILED: 1, SKIPPED: 1 } },
        includes: ["UnimplementedError"],
      },
    },
  },
  {
    language: "elixir",
    native: {
      exit: "nonzero",
      includes: ["5 scenario failed for File manager", "not implemented"],
    },
    adapter: {
      config: "mix.exs",
      paths: ["features"],
      scenarios: 5,
      definitions: {},
      run: {
        setup: [["mix", "deps.get"]],
        success: false,
        cases: 5,
        stepStatuses: { FAILED: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { FAILED: 1, SKIPPED: 1 } },
        includes: ["not implemented"],
      },
    },
  },
  {
    language: "go",
    native: {
      exit: "zero",
      includes: ["github.com/n-at-han-k/pepperoni/cucumber/go"],
    },
    adapter: {
      config: "go.mod",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions("steps_test.go", 22, 23),
      run: {
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
      },
    },
  },
  {
    language: "java",
    native: {
      exit: "nonzero",
      includes: ["Tests run: 5, Failures: 0, Errors: 5", "PendingException"],
    },
    adapter: {
      config: "pom.xml",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions(
        "src/test/java/io/github/n_at_han_k/pepperoni/Steps.java",
        8,
        13,
      ),
      run: {
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
        includes: ["TODO: implement me"],
      },
    },
  },
  {
    language: "javascript",
    native: {
      exit: "nonzero",
      includes: [
        "3 scenarios (2 passed, 1 failed)",
        "AssertionError",
        "cart total of 12 is below the 20 free-shipping minimum",
      ],
    },
    adapter: {
      config: "cucumber.json",
      paths: ["features/**/*.feature"],
      scenarios: 3,
      definitions: {
        'a registered user "ada@example.com" with password "secret"': {
          uri: "features/step_definitions/steps.js",
          line: 7,
        },
        'the user logs in with password "secret"': {
          uri: "features/step_definitions/steps.js",
          line: 15,
        },
        'the login result should be "Welcome, Ada"': {
          uri: "features/step_definitions/steps.js",
          line: 21,
        },
        'a shopping cart containing a "book" priced at 12 and a "pen" priced at 3': {
          uri: "features/step_definitions/steps.js",
          line: 35,
        },
        "the cart total should be 15": {
          uri: "features/step_definitions/steps.js",
          line: 42,
        },
        'a shopping cart containing a "book" priced at 12': {
          uri: "features/step_definitions/steps.js",
          line: 27,
        },
        "the cart should qualify for free shipping": {
          uri: "features/step_definitions/steps.js",
          line: 47,
        },
      },
      run: {
        setup: [["npm", "install", "--no-audit", "--no-fund"]],
        success: false,
        cases: 3,
        stepStatuses: { PASSED: 6, FAILED: 1 },
        selected: { success: true, stepStatuses: { PASSED: 3 } },
        includes: ["cart total of 12 is below the 20 free-shipping minimum"],
      },
    },
  },
  {
    language: "kotlin",
    native: {
      exit: "nonzero",
      includes: ["Tests run: 5, Failures: 0, Errors: 5", "PendingException"],
    },
    adapter: {
      config: "pom.xml",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions(
        "src/test/kotlin/io/github/n_at_han_k/pepperoni/Steps.kt",
        8,
        13,
      ),
      run: {
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
        includes: ["TODO: implement me"],
      },
    },
  },
  {
    language: "perl",
    native: {
      exit: "nonzero",
      includes: [
        "Failed test 'Step ran to completion'",
        "not implemented",
      ],
    },
    adapter: {
      config: "cpanfile",
      paths: ["features"],
      scenarios: 5,
      definitions: {},
      run: {
        setup: [["cpanm", "--notest", "--local-lib-contained", "local", "--installdeps", "."]],
        success: false,
        cases: 5,
        stepStatuses: { FAILED: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { FAILED: 1, SKIPPED: 1 } },
        includes: ["not implemented"],
      },
    },
  },
  {
    language: "php",
    native: {
      exit: "zero",
      includes: ["5 scenarios (5 pending)", "TODO: write pending definition"],
    },
    adapter: {
      config: "behat.yml",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions("src/Steps.php", 10, 18),
      run: {
        setup: [["composer", "install", "--no-interaction", "--quiet"]],
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
        includes: ["TODO: write pending definition"],
      },
    },
  },
  {
    language: "python",
    native: {
      exit: "nonzero",
      includes: [
        "0 scenarios passed, 0 failed, 5 error, 0 skipped",
        "StepNotImplementedError",
      ],
    },
    adapter: {
      config: "behave.ini",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions("features/steps/steps.py", 5, 10),
      run: {
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
      },
    },
  },
  {
    language: "ruby",
    native: {
      exit: "nonzero",
      includes: ["5 scenarios (5 pending)", "TODO (Cucumber::Pending)"],
    },
    adapter: {
      config: "cucumber.yml",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions(
        "features/step_definitions/steps.rb",
        1,
        5,
      ),
      run: {
        setup: [
          ["bundle", "config", "set", "--local", "path", "vendor/bundle"],
          ["bundle", "install"],
        ],
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
      },
    },
  },
  {
    language: "rust",
    native: {
      exit: "nonzero",
      includes: ["5 scenarios (5 failed)", "not implemented: pending step"],
    },
    adapter: {
      config: "Cargo.toml",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions("src/main.rs", 6, 11),
      run: {
        success: false,
        cases: 5,
        stepStatuses: { FAILED: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { FAILED: 1, SKIPPED: 1 } },
        includes: ["not implemented: pending step"],
      },
    },
  },
  {
    language: "scala",
    native: {
      exit: "nonzero",
      includes: ["Tests run: 5, Failures: 0, Errors: 5", "PendingException"],
    },
    adapter: {
      config: "pom.xml",
      paths: ["features"],
      scenarios: 5,
      definitions: fileManagerDefinitions(
        "src/test/scala/io/github/n_at_han_k/pepperoni/Steps.scala",
        7,
        11,
      ),
      run: {
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
        includes: ["TODO: implement me"],
      },
    },
  },
  {
    language: "typescript",
    native: {
      exit: "nonzero",
      includes: ["5 scenarios (5 pending)"],
    },
    adapter: {
      config: "cucumber.json",
      paths: ["features/**/*.feature"],
      scenarios: 5,
      definitions: fileManagerDefinitions("src/steps.ts", 3, 5),
      run: {
        setup: [["npm", "ci"]],
        success: false,
        cases: 5,
        stepStatuses: { PENDING: 5, SKIPPED: 5 },
        selected: { success: false, stepStatuses: { PENDING: 1, SKIPPED: 1 } },
      },
    },
  },
];
