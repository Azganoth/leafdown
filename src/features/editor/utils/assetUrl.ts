export const editorAssetUrl = (name: string) =>
  (import.meta.env.PROD && import.meta.env.MODE === "browser"
    ? "/assets/"
    : import.meta.env.BASE_URL) + name;
