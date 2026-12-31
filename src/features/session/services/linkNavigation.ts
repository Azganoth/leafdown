import { getActiveDocumentKey, getSaveMarkdownFileErrorMessage } from "@/features/document";
import type { HeadingTarget } from "@/features/editor";
import { requestDecision } from "@/lib/confirmation";
import { t } from "@/lib/i18n";
import { getPathParts, isSameNullablePath, isSamePath } from "@/lib/path";
import { notifyError } from "@/lib/toast";

import {
  findTab,
  findTabByPath,
  getActiveTab,
  useSessionStore,
  type NavigationLocation,
} from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
import { saveDocumentTab } from "./documentWorkflows";
import { openMarkdownFileAtPath, notifyOpenMarkdownFileError } from "./openSession";

const HISTORY_LIMIT = 100;

const currentLocation = (): NavigationLocation | null => {
  const tab = getActiveTab(useSessionStore.getState());
  if (!tab) return null;
  const view = documentEditorBridge.getNavigationLocation(getActiveDocumentKey(tab.document));
  if (!view) return null;
  return { tabId: tab.id, path: tab.document.status === "saved" ? tab.document.path : null, view };
};

const push = (stack: readonly NavigationLocation[], location: NavigationLocation) => [
  ...stack.slice(1 - HISTORY_LIMIT),
  location,
];

const remember = (location: NavigationLocation) => {
  useSessionStore.setState(({ navigation }) => ({
    navigation: { back: push(navigation.back, location), forward: [] },
  }));
};

export const rememberHeadingJump = () => {
  const location = currentLocation();
  if (location) remember(location);
};

const openPreview = async (path: string) => {
  try {
    if (!(await openMarkdownFileAtPath(path, { preview: true }))) return null;
    const { activeDocument } = useSessionStore.getState();
    return activeDocument?.status === "saved" && isSamePath(activeDocument.path, path);
  } catch (error) {
    notifyOpenMarkdownFileError(error);
    return false;
  }
};

const openBreadcrumbTarget = async (path: string, replaceTabId?: string) => {
  const before = getActiveTab(useSessionStore.getState());
  if (replaceTabId && before?.id !== replaceTabId) return null;

  try {
    const opened = await openMarkdownFileAtPath(path, {
      ...(replaceTabId &&
        before && {
          prepareReplacement: async () => {
            const tab = getActiveTab(useSessionStore.getState());
            if (tab?.id !== before.id || tab.generation !== before.generation) return false;
            if (!tab.document.isDirty) return tab;
            const name =
              tab.document.status === "saved" ? getPathParts(tab.document.path).name : "";
            const choice = await requestDecision({
              title: t("session.breadcrumbs.unsavedTitle"),
              message: t("session.breadcrumbs.unsavedMessage", { name }),
              confirmLabel: t("session.breadcrumbs.saveAndReplace"),
              alternateLabel: t("session.breadcrumbs.openInNewTab"),
            });
            const latest = getActiveTab(useSessionStore.getState());
            if (
              choice === "cancel" ||
              latest?.id !== tab.id ||
              latest.generation !== tab.generation
            ) {
              return false;
            }
            if (choice === "alternate") return null;
            try {
              if (!(await saveDocumentTab(tab.id))) return false;
            } catch (error) {
              notifyError(getSaveMarkdownFileErrorMessage(error));
              return false;
            }
            const saved = getActiveTab(useSessionStore.getState());
            return saved?.id === tab.id && !saved.document.isDirty ? saved : false;
          },
        }),
    });
    if (!opened) return null;
    const { activeDocument } = useSessionStore.getState();
    return activeDocument?.status === "saved" && isSamePath(activeDocument.path, path);
  } catch (error) {
    notifyOpenMarkdownFileError(error);
    return false;
  }
};

export const followDocumentBreadcrumb = async (path: string, tabId: string, newTab = false) => {
  const source = currentLocation();
  const { navigation } = useSessionStore.getState();
  if (source?.path && isSamePath(source.path, path)) return false;
  if (!(await openBreadcrumbTarget(path, newTab ? undefined : tabId))) return false;
  const current = useSessionStore.getState();
  if (source && navigation === current.navigation) {
    remember({ ...source, replaceInTab: !newTab && source.tabId === current.activeTabId });
  }
  documentEditorBridge.focusWhenShown(path);
  return true;
};

export const followDocumentLink = async (path: string, heading?: HeadingTarget) => {
  const source = currentLocation();
  const { navigation } = useSessionStore.getState();
  if (!(await openPreview(path))) return false;
  const current = useSessionStore.getState();
  if (
    source &&
    navigation === current.navigation &&
    (source.tabId !== current.activeTabId || heading)
  ) {
    remember(source);
  }
  if (heading) documentEditorBridge.requestHeading(path, heading);
  else documentEditorBridge.focusWhenShown(path);
  return true;
};

export const navigateHistory = async (direction: "back" | "forward") => {
  const state = useSessionStore.getState();
  const { navigation } = state;
  const source = currentLocation();
  if (!source) return;
  const other = direction === "back" ? "forward" : "back";
  const stack = navigation[direction];
  const index = stack.findLastIndex((entry) => entry.path !== null || findTab(state, entry.tabId));
  const target = stack[index];
  const remaining = { ...navigation, [direction]: stack.slice(0, Math.max(index, 0)) };
  if (!target) {
    useSessionStore.setState({ navigation: remaining });
    return;
  }

  const originalTab = findTab(state, target.tabId);
  const originalPath = originalTab?.document.status === "saved" ? originalTab.document.path : null;
  const tab =
    originalTab && isSameNullablePath(target.path, originalPath)
      ? originalTab
      : target.path
        ? findTabByPath(state, target.path)
        : undefined;
  if (tab) {
    state.activateTab(tab.id);
  } else if (target.path) {
    const opened = target.replaceInTab
      ? await openBreadcrumbTarget(
          target.path,
          source.tabId === target.tabId ? target.tabId : undefined,
        )
      : await openPreview(target.path);
    if (opened === null) return;
    if (!opened) {
      if (useSessionStore.getState().navigation === navigation) {
        useSessionStore.setState({ navigation: remaining });
      }
      return;
    }
  }
  const { activeDocument, navigation: current } = useSessionStore.getState();
  if (!activeDocument || current !== navigation) return;
  documentEditorBridge.restoreLocation(getActiveDocumentKey(activeDocument), target.view);
  useSessionStore.setState({
    navigation: {
      ...remaining,
      [other]: push(navigation[other], {
        ...source,
        ...(target.replaceInTab && { replaceInTab: true }),
      }),
    },
  });
};
