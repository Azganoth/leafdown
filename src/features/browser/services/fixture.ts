import type {
  DocumentProvider,
  FilePlatform,
  SessionPlatform,
  ResolveMarkdownLinkTargetArgs,
  ResolveMarkdownLinkTargetResult,
  ScanMarkdownFolderResult,
} from "@/features/storage";
import { isSamePath } from "@/lib/path";

const ROOT = "/Examples";
const ARTICLES = [
  {
    name: "Welcome.md",
    content:
      "# Welcome to Leafdown\n\nEdit **Markdown** directly on the page. Try selecting a word and making it bold.\n\nFollow [Field notes](Notes.md) with Ctrl-click or Command-click.\n",
  },
  {
    name: "Notes.md",
    content:
      "# Field notes\n\n- Sketch the trail\n- Pack a notebook\n\nReturn to [[Welcome.md]].\n",
  },
].map((article) => ({ ...article, path: ROOT + "/" + article.name }));

const folder: ScanMarkdownFolderResult = {
  path: ROOT,
  isEmpty: false,
  warnings: [],
  tree: {
    name: "Examples",
    path: ROOT,
    children: ARTICLES.map(({ name, path }) => ({ kind: "file", name, path })),
  },
};

const unsupported = (): never => {
  throw new Error("This operation is unavailable in the browser fixture.");
};

const resolveLink = async ({
  target,
}: ResolveMarkdownLinkTargetArgs): Promise<ResolveMarkdownLinkTargetResult> => {
  const [file] = target.split("#");
  const article = ARTICLES.find(
    ({ name, path }) => file === name || file === "./" + name || file === path,
  );
  return article ? { kind: "localMarkdown", path: article.path } : { kind: "unsupportedTarget" };
};

export const browserProvider: DocumentProvider = {
  capabilities: {
    directories: true,
    nativePaths: false,
    changeNotifications: false,
    assetReads: false,
    recoverableRemoval: false,
    linkUpdates: false,
  },
  async openMarkdownFile({ path }) {
    const article = ARTICLES.find((entry) => isSamePath(entry.path, path));
    if (!article) throw new Error("Unknown example document.");
    return {
      path: article.path,
      content: article.content,
      parentFolderPath: ROOT,
      metadata: {
        sizeBytes: new TextEncoder().encode(article.content).length,
        modifiedAtUnixMs: 0,
      },
      encoding: { name: "UTF-8", bom: false },
      lineEnding: "lf",
      fingerprint: article.name,
    };
  },
  async scanMarkdownFolder({ path }) {
    if (!isSamePath(path, ROOT)) throw new Error("Unknown example folder.");
    return folder;
  },
  resolveMarkdownLinkTarget: resolveLink,
  resolveWikiLinkTarget: resolveLink,
  resolveMarkdownImageTarget: async () => ({ kind: "unsupportedTarget" }),
  saveMarkdownFile: unsupported,
  saveSnapshotCopy: unsupported,
  inspectMarkdownFile: unsupported,
  trashDrawing: unsupported,
  recoverDrawing: unsupported,
  clearAllDocumentHistory: unsupported,
  inspectEntry: unsupported,
  openMarkdownFolder: unsupported,
  createFolderFile: unsupported,
  createArticleDirectory: unsupported,
  renameFolderEntry: unsupported,
  trashFolderEntry: unsupported,
  copyDestinationDirectory: unsupported,
  transferEntry: unsupported,
  readFolderSearchFiles: unsupported,
  preflightFolderReplacement: unsupported,
  writeFolderReplacementFiles: unsupported,
  assetUrl: unsupported,
  readMarkdownImage: unsupported,
  onDocumentChanged: unsupported,
  watchMarkdownDocument: unsupported,
  unwatchMarkdownDocument: unsupported,
  onFolderChanged: unsupported,
  onFolderWatchError: unsupported,
  watchMarkdownFolder: unsupported,
  unwatchMarkdownFolder: unsupported,
};

export const browserFiles: FilePlatform = {
  nativeFiles: false,
  pickPath: unsupported,
  savePath: unsupported,
  extname: unsupported,
  documentDir: unsupported,
  join: unsupported,
  onFileDrop: unsupported,
  inspectDroppedPath: unsupported,
  folderClipboard: unsupported,
  revealItemInDir: unsupported,
  openPath: unsupported,
  openUrl: unsupported,
  openFolderAsset: unsupported,
  openMarkdownLinkTarget: unsupported,
  writeHtmlExport: unsupported,
  fetchRemoteImage: unsupported,
  validateDrawingScene: unsupported,
  validateDrawingImage: unsupported,
};

export const browserSessions: SessionPlatform = {
  windowLabel: unsupported,
  isFocused: unsupported,
  onFocusChanged: unsupported,
  bringWindowForward: unsupported,
  closeWindow: unsupported,
  openNewWindow: unsupported,
  quitApplication: unsupported,
  onCloseRequested: unsupported,
  declineWindowClose: unsupported,
  openFileInNewWindow: unsupported,
  takeLaunchDocumentPaths: unsupported,
  listenForLaunchDocuments: unsupported,
  listOtherDrafts: unsupported,
  setWindowDocuments: unsupported,
  claimWindowDocument: unsupported,
  notifyDocumentsMoved: unsupported,
  notifyDocumentsRemoved: unsupported,
  onWindowDocumentsChanged: unsupported,
  onActivateDocument: unsupported,
  onDocumentsMoved: unsupported,
  onDocumentsRemoved: unsupported,
  reportWindowSession: unsupported,
  restoreWindowSession: unsupported,
  readParkedDocument: unsupported,
  moveParkedDocument: unsupported,
  detachRetainedFolder: unsupported,
  clearKeptSession: unsupported,
  enableKeptSession: unsupported,
  listNamedFolders: unsupported,
  onNamedFoldersChanged: unsupported,
  focusFolderSession: unsupported,
  openFolderSessionInNewWindow: unsupported,
  createNamedFolder: unsupported,
  editNamedFolder: unsupported,
  selectNamedFolder: unsupported,
};

export const openBrowserExamples = async () => ({
  folder: await browserProvider.scanMarkdownFolder({
    path: ROOT,
    ignoredDirectories: [],
    sortOrder: "name",
  }),
  documents: await Promise.all(
    ARTICLES.map(({ path }) => browserProvider.openMarkdownFile({ path })),
  ),
});
