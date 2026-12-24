import type { MarkSchema } from "@milkdown/kit/transformer";

export const LOCAL_LINK_TARGET_ATTRIBUTE = "data-leafdown-local-link-target";

const SUPPORTED_ABSOLUTE_LINK = /^(?:[a-z]:[\\/]|file:\/\/\/[^/])/iu;

export const readLocalLinkTarget = (anchor: HTMLElement) => {
  const target = anchor.getAttribute(LOCAL_LINK_TARGET_ATTRIBUTE)?.trim();
  return target && SUPPORTED_ABSOLUTE_LINK.test(target) ? target : null;
};

export const withLocalLinkTargets = (schema: MarkSchema): MarkSchema => {
  const toDOM = schema.toDOM;
  return {
    ...schema,
    // The browser keeps Milkdown's sanitized href. Leafdown activates local links through Tauri.
    toDOM:
      toDOM &&
      ((mark, inline) => {
        const rendered = toDOM(mark, inline);
        const target = (mark.attrs.href as string).trim();
        if (!SUPPORTED_ABSOLUTE_LINK.test(target) || !Array.isArray(rendered)) return rendered;
        const [tag, attributes, ...children] = rendered;
        return [tag, { ...attributes, [LOCAL_LINK_TARGET_ATTRIBUTE]: target }, ...children];
      }),
    parseDOM: [
      {
        tag: `a[href=""][${LOCAL_LINK_TARGET_ATTRIBUTE}]`,
        getAttrs: (anchor) => {
          const href = readLocalLinkTarget(anchor);
          return href ? { href, title: anchor.getAttribute("title") } : false;
        },
      },
      ...(schema.parseDOM ?? []),
    ],
  };
};
