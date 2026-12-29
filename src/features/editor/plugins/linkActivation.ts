import { parserCtx } from "@milkdown/kit/core";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

import { t } from "@/lib/i18n";
import { hasPointerCoordinates, isPrimaryModifierEvent } from "@/lib/input";
import { isSamePath } from "@/lib/path";
import { notifyWarning } from "@/lib/toast";

import {
  activateMarkdownLink,
  touchLinkHandlers,
  type MarkdownLinkContext,
} from "../utils/linkActivation";
import { getLinkPreviewDestination } from "../utils/linkPreview";
import { EMPTY_MARKDOWN_REFERENCE_CONTEXT } from "../utils/markdownReferences";
import { getRenderedLinkAtTarget, getRenderedLinkTextRange } from "../utils/renderedLinks";
import { findFragmentHeading, jumpToHeading } from "../utils/wikiHeadings";

export const leafdownLinkActivationPluginKey = new PluginKey<
  (view: EditorView, target: string) => Promise<boolean>
>("leafdownLinkActivation");

export const openMarkdownLink = (view: EditorView, target: string) =>
  leafdownLinkActivationPluginKey.getState(view.state)?.(view, target) ?? false;

const DEFAULT_LINK_CONTEXT: MarkdownLinkContext = {
  ...EMPTY_MARKDOWN_REFERENCE_CONTEXT,
  onOpenMarkdownPath: () => false,
};

const getClickedLinkPosition = (view: EditorView, event: MouseEvent, link: HTMLAnchorElement) => {
  const range = getRenderedLinkTextRange(view, link);
  const positionAtClick = hasPointerCoordinates(event)
    ? view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
    : null;

  if (
    positionAtClick !== null &&
    positionAtClick !== undefined &&
    (!range || (range.from <= positionAtClick && positionAtClick <= range.to))
  ) {
    return positionAtClick;
  }

  return range?.to ?? null;
};

const placeCaretInLink = (view: EditorView, event: MouseEvent, link: HTMLAnchorElement) => {
  const position = getClickedLinkPosition(view, event, link);

  if (position === null) {
    return;
  }

  const selection = TextSelection.near(view.state.doc.resolve(position));

  view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
  view.focus();
};

export const createLeafdownLinkActivationPlugin = (
  getLinkContext: () => MarkdownLinkContext = () => DEFAULT_LINK_CONTEXT,
) =>
  $prose((ctx) => {
    const activate = async (view: EditorView, target: string) => {
      const context = getLinkContext();
      const { path, heading: fragment } = getLinkPreviewDestination({ kind: "markdown", target });
      if (!fragment) return activateMarkdownLink({ ...context, target });

      const missing = () => {
        notifyWarning(t("editor.link.missingHeading"), fragment);
        return false;
      };
      const jump = () =>
        jumpToHeading(view, { fragment }, context.onBeforeHeadingJump) || missing();
      if (!path) return jump();

      return activateMarkdownLink({
        ...context,
        target,
        onOpenMarkdownPath: async (resolved) => {
          if (view.isDestroyed) return false;
          if (context.documentPath && isSamePath(resolved, context.documentPath)) return jump();
          if (context.onReadMarkdownPath) {
            const markdown = await context.onReadMarkdownPath(resolved, true);
            if (view.isDestroyed) return false;
            if (!findFragmentHeading(ctx.get(parserCtx)(markdown), fragment)) return missing();
          }
          return context.onOpenMarkdownPath(resolved, { fragment });
        },
      });
    };
    return new Plugin({
      key: leafdownLinkActivationPluginKey,
      state: { init: () => activate, apply: (_, current) => current },
      props: {
        handleDOMEvents: {
          ...touchLinkHandlers(getRenderedLinkAtTarget, (view, link) => {
            void activate(view, link.target);
          }),
          // The native caret would enter the link on mousedown, and its source projection would
          // replace the rendered target before click.
          mousedown: (view, event) => {
            if (
              event.button !== 0 ||
              !isPrimaryModifierEvent(event) ||
              !getRenderedLinkAtTarget(view, event.target)
            ) {
              return false;
            }

            event.preventDefault();

            return true;
          },
          click: (view, event) => {
            const link = getRenderedLinkAtTarget(view, event.target);

            if (!link) {
              return false;
            }

            event.preventDefault();

            if (event.button !== 0) {
              return true;
            }

            if (!isPrimaryModifierEvent(event)) {
              placeCaretInLink(view, event, link.element);
              return true;
            }

            void activate(view, link.target);

            return true;
          },
          auxclick: (view, event) => {
            if (!getRenderedLinkAtTarget(view, event.target)) {
              return false;
            }

            event.preventDefault();

            return true;
          },
        },
      },
    });
  });
