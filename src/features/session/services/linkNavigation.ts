import { getActiveDocumentKey } from "@/features/document";
import type { HeadingTarget } from "@/features/editor";
import { isSamePath } from "@/lib/path";

import { findTab, getActiveTab, useSessionStore, type NavigationLocation } from "../stores/session";
import { documentEditorBridge } from "./documentEditorBridge";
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

  const tab = findTab(state, target.tabId);
  if (tab) {
    state.activateTab(tab.id);
  } else if (target.path) {
    const opened = await openPreview(target.path);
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
    navigation: { ...remaining, [other]: push(navigation[other], source) },
  });
};
