const scenarioTargets = {
  "block-selection": ["block-selection"],
  callouts: ["callouts"],
  citations: ["citations"],
  "command-palette": ["command-palette"],
  frontmatter: ["frontmatter"],
  drawing: ["drawing"],
  diagnostics: ["diagnostics"],
  "document-lifecycle": ["document-lifecycle"],
  "document-tabs": ["document-tabs"],
  "document-watcher": ["document-watcher"],
  "document-workspace-actions": ["document-workspace-actions"],
  "find-and-replace": ["find-and-replace"],
  "keyboard-shortcuts": ["keyboard-shortcuts"],
  "multiple-windows": ["multiple-windows"],
  "named-folders": ["named-folders-switch", "named-folders-restore"],
  "heading-outline": ["heading-outline"],
  "folder-watcher": ["folder-watcher"],
  "folder-actions": ["folder-actions"],
  "folder-search": ["folder-search"],
  "help-pages": ["help-pages"],
  "rendered-images": ["rendered-images"],
  "remote-images": ["remote-images"],
  "rendered-html": ["rendered-html"],
  "rendered-math": ["rendered-math"],
  "rendered-mermaid": ["rendered-mermaid"],
  "separator-presentation": ["separator-presentation"],
  "code-collapse": ["code-collapse"],
  "link-actions": ["link-actions"],
  "table-controls": ["table-controls"],
  "support-links": ["support-links"],
  "missing-document-error": ["missing-document-error"],
  "legacy-encoding": ["legacy-encoding"],
  "launch-document": ["launch-document"],
  persistence: ["persistence-write", "persistence-restart"],
  "revision-history": ["revision-history-write", "revision-history-restart"],
  "kept-session": ["kept-session-quit", "kept-session-restore"],
  "release-notes": [
    "release-notes-first-install",
    "release-notes-upgrade",
    "release-notes-restart",
  ],
  "window-lifecycle": ["window-lifecycle"],
  "wiki-links": ["wiki-links"],
} as const;

export const MAX_DESKTOP_E2E_WORKERS = 4;

const validScenarioTargets = Object.keys(scenarioTargets).join(", ");

const selectionError = (reason: string) =>
  new Error(
    `${reason}\nUsage: pnpm test:e2e:desktop:run -- [--scenario <name>] [--workers <1-${MAX_DESKTOP_E2E_WORKERS}>]\nValid scenarios: ${validScenarioTargets}`,
  );

export interface DesktopE2ERunSelection {
  scenarioGroups: string[][];
  workerCount: number;
}

export const selectDesktopE2ERun = (arguments_: readonly string[]): DesktopE2ERunSelection => {
  const options = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  let scenarioTarget: keyof typeof scenarioTargets | undefined;
  let workerCount = 1;

  for (let index = 0; index < options.length; index += 2) {
    const option = options[index];
    const value = options[index + 1];

    if (!value) {
      throw selectionError(`Expected a value after ${option ?? "the final option"}.`);
    }

    if (option === "--scenario") {
      if (scenarioTarget) {
        throw selectionError("The --scenario option may only be provided once.");
      }

      if (!(value in scenarioTargets)) {
        throw selectionError(`Unknown desktop E2E scenario: ${value}.`);
      }

      scenarioTarget = value as keyof typeof scenarioTargets;
      continue;
    }

    if (option === "--workers") {
      if (workerCount !== 1 || options.slice(0, index).includes("--workers")) {
        throw selectionError("The --workers option may only be provided once.");
      }

      const parsedWorkerCount = Number(value);

      if (
        !Number.isInteger(parsedWorkerCount) ||
        parsedWorkerCount < 1 ||
        parsedWorkerCount > MAX_DESKTOP_E2E_WORKERS
      ) {
        throw selectionError(
          `Desktop E2E workers must be an integer from 1 to ${MAX_DESKTOP_E2E_WORKERS}.`,
        );
      }

      workerCount = parsedWorkerCount;
      continue;
    }

    throw selectionError(`Unknown desktop E2E option: ${option}.`);
  }

  return {
    scenarioGroups: scenarioTarget
      ? [[...scenarioTargets[scenarioTarget]]]
      : Object.values(scenarioTargets).map((scenarioNames) => [...scenarioNames]),
    workerCount,
  };
};
