import { menu } from "@blocksuite/affine/components/context-menu";
import { LinkIcon } from "@blocksuite/affine/components/icons";
import { FrameBlockModel } from "@blocksuite/affine/model";
import {
  ToolbarModuleIdentifier,
  type ToolbarActions,
  type ToolbarContext,
} from "@blocksuite/affine/shared/services";
import type { ExtensionType } from "@blocksuite/affine/store";
import {
  QuickToolIdentifier,
  SeniorToolExtension,
  type QuickTool,
  type ToolBuilder,
} from "@blocksuite/affine/widgets/edgeless-toolbar";
import { html } from "lit";

import type { Translate } from "@/lib/i18n";

const dispatch = (host: HTMLElement, name: string, detail?: string) => {
  host.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
};

// A crop never owns the objects underneath it. BlockSuite's group operations
// and conversions would create models outside the drawing file format.
const drawingActions = (actions: ToolbarActions, t: Translate): ToolbarActions =>
  actions
    .filter(
      ({ id }) =>
        ![
          "a.release-from-group",
          "c.add-group",
          "b.create-group",
          "b.ungroup",
          "d.conversions",
          "reload",
        ].includes(id),
    )
    .map((action) => {
      if ("actions" in action) return { ...action, actions: drawingActions(action.actions, t) };
      if ("generate" in action) return action;
      switch (action.id) {
        case "a.insert-into-page": {
          const label = t("drawing.control.insertIntoPage");
          return {
            ...action,
            label,
            tooltip: label,
            run(ctx: ToolbarContext) {
              const frame = ctx.getCurrentModelByType(FrameBlockModel);
              if (frame) dispatch(ctx.host, "leafdown-insert", frame.id);
            },
          };
        }
        case "a.bring-to-front":
        case "b.bring-forward":
        case "c.send-backward":
        case "c.send-to-back":
        case "a.draw-connector":
          return {
            ...action,
            when(ctx: ToolbarContext) {
              return (
                !ctx.getSurfaceModelsByType(FrameBlockModel).length &&
                (typeof action.when === "function" ? action.when(ctx) : action.when !== false)
              );
            },
          };
        case "b.lock":
          return { ...action, when: (ctx: ToolbarContext) => ctx.getSurfaceModels().length === 1 };
        case "copy":
        case "duplicate":
          return {
            ...action,
            run: (ctx: ToolbarContext) => dispatch(ctx.host, "leafdown-" + action.id),
          };
        case "e.delete":
          return {
            ...action,
            run(ctx: ToolbarContext) {
              const models = ctx.getSurfaceModels();
              if (models.length === 1 && models[0] instanceof FrameBlockModel)
                dispatch(ctx.host, "leafdown-delete-frame", models[0].id);
              else action.run?.(ctx);
            },
          };
        default:
          return action;
      }
    });

const cardTool =
  (t: Translate): ToolBuilder<QuickTool> =>
  ({ block }) => {
    const select = () => dispatch(block.std.host, "leafdown-link");
    const name = t("drawing.card");
    return {
      content: html`<button
        type="button"
        aria-label=${name}
        data-leafdown-label="card"
        style="border:none;background:none;cursor:pointer;padding:6px;color:inherit"
        @click=${select}
      >
        ${LinkIcon}<affine-tooltip></affine-tooltip>
      </button>`,
      menu: menu.action({ name, prefix: LinkIcon, select }),
    };
  };

export const drawingToolbar = (t: Translate): ExtensionType[] => [
  SeniorToolExtension("image", ({ block }) => ({
    name: t("drawing.image"),
    content: html`<button
      type="button"
      aria-label=${t("drawing.image")}
      data-leafdown-label="image"
      style="cursor:pointer;background:none;border:none;padding:4px;transform:rotate(-6deg) translateY(6px)"
      @click=${() => dispatch(block.std.host, "leafdown-media")}
    >
      <svg width="66" height="52" viewBox="0 0 66 52" aria-hidden="true">
        <rect
          x="10"
          y="4"
          width="52"
          height="40"
          rx="5"
          fill="#f7ce65"
          transform="rotate(14 36 24)"
        />
        <rect
          x="3"
          y="8"
          width="54"
          height="40"
          rx="5"
          fill="#83caff"
          stroke="white"
          stroke-width="3"
        />
        <circle cx="42" cy="19" r="5" fill="#fff5b2" />
        <path d="M5 41L19 23L32 36L40 29L55 43V46H5Z" fill="#28745f" />
      </svg>
      <affine-tooltip></affine-tooltip>
    </button>`,
  })),
  {
    setup(di) {
      di.override(QuickToolIdentifier("link"), () => cardTool(t));
      const provider = di.provider();
      const configure = (type: string, adapt: (actions: ToolbarActions) => ToolbarActions) => {
        const identifier = ToolbarModuleIdentifier("affine:surface:" + type);
        const module = provider.get(identifier);
        const { config } = module;
        di.override(identifier, {
          ...module,
          config: { ...config, actions: adapt(config.actions) },
        });
      };
      configure("*", (actions) => drawingActions(actions, t));
      configure("frame", (actions) => drawingActions(actions, t));
      configure("image", (actions) => actions.filter(({ id }) => id === "a.download"));
      configure("embed-linked-doc", (actions) => actions.filter(({ id }) => id === "e.scale"));
      configure("note", (actions) =>
        actions.filter(({ id }) => ["d.style", "f.auto-height", "g.scale"].includes(id)),
      );
    },
  },
];
