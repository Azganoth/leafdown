import { useMediaQuery } from "@base-ui/react/unstable-use-media-query";
import type { LucideIcon } from "lucide-react";
import {
  FileTextIcon,
  PaletteIcon,
  PencilIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldTitle,
} from "@/components/ui/field";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type LineEnding, type NewDocumentExtension } from "@/features/document";
import type { DocumentFont, DocumentLineSpacing, DocumentTypography } from "@/features/editor";
import type { ArticleSortOrder, FileIconStyle } from "@/features/folder-context";
import { documentProvider, sessionPlatform } from "@/features/storage";
import { notifyOperationFailure } from "@/lib/errors";
import {
  getAvailableLocales,
  getChosenLocale,
  getLanguageDisplayName,
  getSystemLanguages,
  resolveLocale,
  SYSTEM_LANGUAGE,
  useLocalization,
  type MessageId,
} from "@/lib/i18n";
import { notifyError, notifySuccess } from "@/lib/toast";
import { cn } from "@/lib/utils";

import { restoreDefaultSettings } from "../services/windowPreferences";
import {
  type AppearanceAccentColor,
  type AppearanceTheme,
  DOCUMENT_TEXT_SIZES,
  type DropBehavior,
  useSettingsStore,
} from "../stores/settings";
import { AssistantSetupPreference } from "./assistant-setup-preference";
import { HostingAccessPreference } from "./hosting-access-preference";
import { HostingPreference } from "./hosting-preference";
import {
  type ChoiceOption,
  ListPreferenceField,
  PreferenceChoice,
  PreferenceSwitch,
} from "./preference-controls";

interface LocalizedOption<Value extends string> {
  labelId: MessageId;
  value: Value;
}

const APPEARANCE_THEME_OPTIONS: LocalizedOption<AppearanceTheme>[] = [
  { labelId: "preferences.theme.system", value: "system" },
  { labelId: "preferences.theme.light", value: "light" },
  { labelId: "preferences.theme.dark", value: "dark" },
];

const FILE_ICON_STYLE_OPTIONS: LocalizedOption<FileIconStyle>[] = [
  { labelId: "preferences.fileIconStyle.neutral", value: "neutral" },
  { labelId: "preferences.fileIconStyle.colored", value: "colored" },
];

const APPEARANCE_ACCENT_COLOR_OPTIONS: LocalizedOption<AppearanceAccentColor>[] = [
  { labelId: "preferences.accentColor.neutral", value: "neutral" },
  { labelId: "preferences.accentColor.red", value: "red" },
  { labelId: "preferences.accentColor.orange", value: "orange" },
  { labelId: "preferences.accentColor.amber", value: "amber" },
  { labelId: "preferences.accentColor.emerald", value: "emerald" },
  { labelId: "preferences.accentColor.cyan", value: "cyan" },
  { labelId: "preferences.accentColor.blue", value: "blue" },
  { labelId: "preferences.accentColor.violet", value: "violet" },
  { labelId: "preferences.accentColor.fuchsia", value: "fuchsia" },
];

type DocumentFontOption = { value: DocumentFont; className: string } & (
  | { label: string }
  | { labelId: MessageId }
);

const DOCUMENT_FONT_OPTIONS: DocumentFontOption[] = [
  { label: "Inter", value: "inter", className: "font-sans" },
  { label: "IBM Plex Sans", value: "ibm-plex-sans", className: "font-ibm-plex-sans" },
  {
    label: "Atkinson Hyperlegible Next",
    value: "atkinson-hyperlegible",
    className: "font-atkinson-hyperlegible",
  },
  { label: "Literata", value: "literata", className: "font-literata" },
  { labelId: "preferences.documentFont.system", value: "system", className: "font-system" },
];

const LINE_SPACING_OPTIONS: LocalizedOption<DocumentLineSpacing>[] = [
  { labelId: "preferences.lineSpacing.compact", value: "compact" },
  { labelId: "preferences.lineSpacing.default", value: "default" },
  { labelId: "preferences.lineSpacing.relaxed", value: "relaxed" },
];

interface AccentColorPreviewProps {
  accentColor: AppearanceAccentColor;
}

function AccentColorPreview({ accentColor }: AccentColorPreviewProps) {
  return (
    <span
      aria-hidden
      data-accent-color-preview={accentColor}
      className="size-3 shrink-0 rounded-full border border-black/10 dark:border-white/15"
    />
  );
}

const ARTICLE_SORT_OPTIONS: LocalizedOption<ArticleSortOrder>[] = [
  { labelId: "preferences.articleSortOrder.name", value: "name" },
  { labelId: "preferences.articleSortOrder.modifiedDate", value: "modifiedDate" },
  { labelId: "preferences.articleSortOrder.type", value: "type" },
];

const NEW_DOCUMENT_EXTENSION_OPTIONS: ChoiceOption<NewDocumentExtension>[] = [
  { label: ".md", value: ".md" },
  { label: ".markdown", value: ".markdown" },
];

const LINE_ENDING_OPTIONS: ChoiceOption<LineEnding>[] = [
  { label: "LF", value: "lf" },
  { label: "CRLF", value: "crlf" },
];

const FOLDER_DROP_BEHAVIOR_OPTIONS: LocalizedOption<DropBehavior>[] = [
  { labelId: "preferences.dropBehavior.open", value: "open" },
  { labelId: "preferences.dropBehavior.insertFolderLink", value: "insertLink" },
];

const MARKDOWN_FILE_DROP_BEHAVIOR_OPTIONS: LocalizedOption<DropBehavior>[] = [
  { labelId: "preferences.dropBehavior.open", value: "open" },
  { labelId: "preferences.dropBehavior.insertFileLink", value: "insertLink" },
];

const PREFERENCE_TABS = [
  { value: "general", labelId: "preferences.tab.general", icon: SlidersHorizontalIcon },
  { value: "files", labelId: "preferences.tab.files", icon: FileTextIcon },
  { value: "editor", labelId: "preferences.tab.editor", icon: PencilIcon },
  { value: "appearance", labelId: "preferences.tab.appearance", icon: PaletteIcon },
] satisfies { value: string; labelId: MessageId; icon: LucideIcon }[];

const COMPACT_PREFERENCES_QUERY = "(width < 40rem), (height < 21rem)";

interface PreferencesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  renderTypographyPreview?: (typography: DocumentTypography) => ReactNode;
}

export function PreferencesDialog({
  open,
  onOpenChange,
  renderTypographyPreview,
}: PreferencesDialogProps) {
  const { t } = useLocalization();
  const [resetOpen, setResetOpen] = useState(false);
  const compact = useMediaQuery(COMPACT_PREFERENCES_QUERY, { noSsr: true });

  const restoreDefaults = () => {
    setResetOpen(false);
    void restoreDefaultSettings().catch((error) =>
      notifyOperationFailure(
        t("preferences.restoreDefaults.alwaysOnTopFailed"),
        error,
        "restoreDefaultSettings",
      ),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[calc(50%+0.75rem)] flex h-[min(42rem,calc(100dvh-4.5rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(50rem,calc(100%-3rem))]">
        <DialogHeader className="shrink-0 border-b px-5 pt-5 pr-14 pb-4 sm:pl-6">
          <DialogTitle className="text-lg leading-tight font-semibold tracking-tight">
            {t("preferences.title")}
          </DialogTitle>
        </DialogHeader>

        <Tabs
          orientation={compact ? "horizontal" : "vertical"}
          defaultValue="general"
          className="min-h-0 flex-1 gap-0"
        >
          <TabsList
            className={cn(
              "shrink-0 justify-start",
              compact
                ? "w-full overflow-x-auto border-b p-2 group-data-horizontal/tabs:h-auto"
                : "w-44 overflow-y-auto border-r px-3 py-4 group-data-vertical/tabs:h-full",
            )}
            variant="line"
            aria-label={t("preferences.sections")}
          >
            {PREFERENCE_TABS.map(({ value, labelId, icon: Icon }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="h-auto flex-none gap-2 py-2 group-data-horizontal/tabs:flex-auto group-data-vertical/tabs:whitespace-normal max-[24rem]:text-xs"
              >
                <Icon className="max-[32rem]:hidden" data-icon="inline-start" />
                {t(labelId)}
              </TabsTrigger>
            ))}
          </TabsList>

          <PreferencePanel value="general">
            <GeneralPreferences />
          </PreferencePanel>
          <PreferencePanel value="files">
            <FilePreferences />
          </PreferencePanel>
          <PreferencePanel value="editor">
            <EditorPreferences />
          </PreferencePanel>
          <PreferencePanel value="appearance">
            <AppearancePreferences renderTypographyPreview={renderTypographyPreview} />
          </PreferencePanel>
        </Tabs>

        <DialogFooter className="shrink-0 flex-row items-center justify-between border-t bg-muted/40 px-3 py-2 sm:justify-between sm:pr-6">
          <Button type="button" size="sm" variant="ghost" onClick={() => setResetOpen(true)}>
            <RotateCcwIcon data-icon="inline-start" />
            {t("preferences.restoreDefaults")}
          </Button>
          <DialogDescription className="text-xs max-[30rem]:sr-only">
            {t("preferences.scope")}
          </DialogDescription>
        </DialogFooter>
        <Dialog open={resetOpen} onOpenChange={setResetOpen}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{t("preferences.reset.title")}</DialogTitle>
              <DialogDescription>{t("preferences.reset.description")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setResetOpen(false)} autoFocus>
                {t("preferences.reset.cancel")}
              </Button>
              <Button onClick={restoreDefaults}>{t("preferences.reset.confirm")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

function PreferencePanel({ value, children }: { value: string; children: ReactNode }) {
  return (
    <TabsContent value={value} tabIndex={-1} className="min-h-0 min-w-0 data-ending-style:hidden">
      <ScrollArea
        className="h-full"
        viewportClassName="focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <FieldGroup className="gap-4 px-5 py-4 wrap-anywhere **:data-[slot=field-description]:text-[0.8125rem] motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in-0 sm:px-6">
          {children}
        </FieldGroup>
      </ScrollArea>
    </TabsContent>
  );
}

function GeneralPreferences() {
  const { t } = useLocalization();
  const articleSortOrder = useSettingsStore((state) => state.articleSortOrder);
  const recordRecentItems = useSettingsStore((state) => state.recordRecentItems);
  const showAllFiles = useSettingsStore((state) => state.showAllFiles);
  const updateLinksOnMove = useSettingsStore((state) => state.updateLinksOnMove);
  const sidebarVisible = useSettingsStore((state) => state.sidebarVisible);
  const statusBarVisible = useSettingsStore((state) => state.statusBarVisible);
  const updateSetting = useSettingsStore((state) => state.updateSetting);

  return (
    <>
      <LanguagePreference />
      <PreferenceSwitch
        label={t("preferences.recordRecentItems.label")}
        description={t("preferences.recordRecentItems.description")}
        checked={recordRecentItems}
        onCheckedChange={(checked) => updateSetting("recordRecentItems", checked)}
      />
      <PreferenceSwitch
        label={t("preferences.sidebarVisible.label")}
        description={t("preferences.sidebarVisible.description")}
        checked={sidebarVisible}
        onCheckedChange={(checked) => updateSetting("sidebarVisible", checked)}
      />
      <PreferenceSwitch
        label={t("preferences.statusBarVisible.label")}
        description={t("preferences.statusBarVisible.description")}
        checked={statusBarVisible}
        onCheckedChange={(checked) => updateSetting("statusBarVisible", checked)}
      />
      <PreferenceChoice
        label={t("preferences.articleSortOrder.label")}
        value={articleSortOrder}
        options={ARTICLE_SORT_OPTIONS.map(({ labelId, value }) => ({ label: t(labelId), value }))}
        onValueChange={(value) => updateSetting("articleSortOrder", value)}
      />
      <PreferenceSwitch
        label={t("preferences.showAllFiles.label")}
        description={t("preferences.showAllFiles.description")}
        checked={showAllFiles}
        onCheckedChange={(checked) => updateSetting("showAllFiles", checked)}
      />
      <PreferenceChoice
        label={t("preferences.updateLinksOnMove.label")}
        value={updateLinksOnMove}
        options={[
          { value: "ask", label: t("preferences.updateLinksOnMove.ask") },
          { value: "always", label: t("preferences.updateLinksOnMove.always") },
          { value: "never", label: t("preferences.updateLinksOnMove.never") },
        ]}
        onValueChange={(value) => updateSetting("updateLinksOnMove", value)}
      />
    </>
  );
}

interface LanguageOption {
  label: string;
  lang?: string;
  value: string;
}

function LanguagePreference() {
  const { locale, t } = useLocalization();
  const descriptionId = useId();
  const language = useSettingsStore((state) => state.language);
  const updateSetting = useSettingsStore((state) => state.updateSetting);
  const availableLocales = getAvailableLocales();
  const systemLocale = resolveLocale(SYSTEM_LANGUAGE, getSystemLanguages());
  const options: LanguageOption[] = [
    {
      label: t("preferences.language.system", {
        language: getLanguageDisplayName(systemLocale, locale),
      }),
      value: SYSTEM_LANGUAGE,
    },
    ...availableLocales.map((availableLocale) => ({
      label: getLanguageDisplayName(availableLocale),
      lang: availableLocale,
      value: availableLocale,
    })),
  ];
  const selectedValue = getChosenLocale(language, availableLocales) ?? SYSTEM_LANGUAGE;

  return (
    <Field
      orientation="responsive"
      className="gap-2 @md/field-group:has-[>[data-slot=field-content]]:items-center"
    >
      <FieldContent>
        <FieldTitle>{t("preferences.language.label")}</FieldTitle>
        <FieldDescription id={descriptionId}>
          {t("preferences.language.description")}
        </FieldDescription>
      </FieldContent>
      <Select
        items={options}
        value={selectedValue}
        onValueChange={(value) => {
          if (value) {
            updateSetting("language", value);
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="@md/field-group:basis-60"
          aria-label={t("preferences.language.label")}
          aria-describedby={descriptionId}
        >
          <SelectValue>
            {(value: string | null) => {
              const option = options.find((candidate) => candidate.value === value);

              return option ? (
                <span className="truncate" lang={option.lang}>
                  {option.label}
                </span>
              ) : null;
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} lang={option.lang}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

function FilePreferences() {
  const { t } = useLocalization();
  const defaultNewDocumentExtension = useSettingsStore(
    (state) => state.defaultNewDocumentExtension,
  );
  const defaultNewDocumentLineEnding = useSettingsStore(
    (state) => state.defaultNewDocumentLineEnding,
  );
  const ignoredDirectories = useSettingsStore((state) => state.ignoredDirectories);
  const indexFileNames = useSettingsStore((state) => state.indexFileNames);
  const insertFinalNewline = useSettingsStore((state) => state.insertFinalNewline);
  const restoreSession = useSettingsStore((state) => state.restoreSession);
  const whenDroppingFolder = useSettingsStore((state) => state.whenDroppingFolder);
  const whenDroppingMarkdownFile = useSettingsStore((state) => state.whenDroppingMarkdownFile);
  const updateSetting = useSettingsStore((state) => state.updateSetting);

  return (
    <>
      <PreferenceChoice
        label={t("preferences.defaultNewDocumentExtension.label")}
        value={defaultNewDocumentExtension}
        options={NEW_DOCUMENT_EXTENSION_OPTIONS}
        onValueChange={(value) => updateSetting("defaultNewDocumentExtension", value)}
      />
      <PreferenceChoice
        label={t("preferences.defaultNewDocumentLineEnding.label")}
        value={defaultNewDocumentLineEnding}
        options={LINE_ENDING_OPTIONS}
        onValueChange={(value) => updateSetting("defaultNewDocumentLineEnding", value)}
      />
      <PreferenceSwitch
        label={t("preferences.insertFinalNewline.label")}
        description={t("preferences.insertFinalNewline.description")}
        checked={insertFinalNewline}
        onCheckedChange={(checked) => updateSetting("insertFinalNewline", checked)}
      />
      <PreferenceSwitch
        label={t("preferences.restoreSession.label")}
        description={t("preferences.restoreSession.description")}
        checked={restoreSession}
        onCheckedChange={(checked) => updateSetting("restoreSession", checked)}
      />
      <PreferenceChoice
        label={t("preferences.whenDroppingFolder.label")}
        value={whenDroppingFolder}
        options={FOLDER_DROP_BEHAVIOR_OPTIONS.map(({ labelId, value }) => ({
          label: t(labelId),
          value,
        }))}
        onValueChange={(value) => updateSetting("whenDroppingFolder", value)}
      />
      <PreferenceChoice
        label={t("preferences.whenDroppingMarkdownFile.label")}
        value={whenDroppingMarkdownFile}
        options={MARKDOWN_FILE_DROP_BEHAVIOR_OPTIONS.map(({ labelId, value }) => ({
          label: t(labelId),
          value,
        }))}
        onValueChange={(value) => updateSetting("whenDroppingMarkdownFile", value)}
      />
      <ListPreferenceField
        label={t("preferences.indexFileNames.label")}
        description={t("preferences.indexFileNames.description")}
        items={indexFileNames}
        onItemsChange={(items) => updateSetting("indexFileNames", items)}
      />
      <ListPreferenceField
        label={t("preferences.ignoredDirectories.label")}
        description={t("preferences.ignoredDirectories.description")}
        items={ignoredDirectories}
        onItemsChange={(items) => updateSetting("ignoredDirectories", items)}
      />
      <HistoryPreference />
      {sessionPlatform.localAssistantSetup && (
        <AssistantSetupPreference prepareLocal={sessionPlatform.localAssistantSetup} />
      )}
      {sessionPlatform.hosting && <HostingPreference hosting={sessionPlatform.hosting} />}
      {sessionPlatform.hostingAccess && (
        <HostingAccessPreference access={sessionPlatform.hostingAccess} />
      )}
    </>
  );
}

function HistoryPreference() {
  const { t } = useLocalization();
  const descriptionId = useId();
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const clearHistory = async () => {
    setClearing(true);
    try {
      await documentProvider.clearAllDocumentHistory();
      setOpen(false);
      notifySuccess(t("preferences.history.cleared"));
    } catch {
      setOpen(false);
      notifyError(t("preferences.history.clearFailed"));
    } finally {
      setClearing(false);
    }
  };

  return (
    <Field>
      <FieldContent>
        <FieldTitle>{t("preferences.history.label")}</FieldTitle>
        <FieldDescription id={descriptionId}>
          {t("preferences.history.description")}
        </FieldDescription>
      </FieldContent>
      <Dialog open={open} onOpenChange={(nextOpen) => !clearing && setOpen(nextOpen)}>
        <Button
          type="button"
          variant="outline"
          aria-describedby={descriptionId}
          className="self-start sm:w-fit"
          onClick={() => setOpen(true)}
        >
          {t("preferences.history.clear")}
        </Button>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("preferences.history.confirmTitle")}</DialogTitle>
            <DialogDescription>{t("preferences.history.confirmation")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={clearing} autoFocus>
              {t("preferences.reset.cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void clearHistory()} disabled={clearing}>
              {t("preferences.history.clear")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Field>
  );
}

function EditorPreferences() {
  const { t } = useLocalization();
  const autoPairBracketsAndQuotes = useSettingsStore((state) => state.autoPairBracketsAndQuotes);
  const displayCodeBlockLineNumbers = useSettingsStore(
    (state) => state.displayCodeBlockLineNumbers,
  );
  const hexColorPreview = useSettingsStore((state) => state.hexColorPreview);
  const softWrapCodeBlocks = useSettingsStore((state) => state.softWrapCodeBlocks);
  const updateSetting = useSettingsStore((state) => state.updateSetting);

  return (
    <>
      <PreferenceSwitch
        label={t("preferences.autoPairBracketsAndQuotes.label")}
        description={t("preferences.autoPairBracketsAndQuotes.description")}
        checked={autoPairBracketsAndQuotes}
        onCheckedChange={(checked) => updateSetting("autoPairBracketsAndQuotes", checked)}
      />
      <PreferenceSwitch
        label={t("preferences.displayCodeBlockLineNumbers.label")}
        description={t("preferences.displayCodeBlockLineNumbers.description")}
        checked={displayCodeBlockLineNumbers}
        onCheckedChange={(checked) => updateSetting("displayCodeBlockLineNumbers", checked)}
      />
      <PreferenceSwitch
        label={t("preferences.softWrapCodeBlocks.label")}
        description={t("preferences.softWrapCodeBlocks.description")}
        checked={softWrapCodeBlocks}
        onCheckedChange={(checked) => updateSetting("softWrapCodeBlocks", checked)}
      />
      <PreferenceChoice
        label={t("preferences.hexColorPreview.label")}
        description={t("preferences.hexColorPreview.description")}
        value={hexColorPreview}
        options={[
          { label: t("preferences.hexColorPreview.underline"), value: "underline" },
          { label: t("preferences.hexColorPreview.mixed"), value: "mixed" },
        ]}
        onValueChange={(value) => {
          if (value === "mixed" || value === "underline") updateSetting("hexColorPreview", value);
        }}
      />
    </>
  );
}

interface AppearancePreferencesProps {
  renderTypographyPreview?: (typography: DocumentTypography) => ReactNode;
}

function AppearancePreferences({ renderTypographyPreview }: AppearancePreferencesProps) {
  const { t } = useLocalization();
  const accentColor = useSettingsStore((state) => state.accentColor);
  const theme = useSettingsStore((state) => state.theme);
  const fileIconStyle = useSettingsStore((state) => state.fileIconStyle);
  const documentFont = useSettingsStore((state) => state.documentFont);
  const textSize = useSettingsStore((state) => state.textSize);
  const lineSpacing = useSettingsStore((state) => state.lineSpacing);
  const updateSetting = useSettingsStore((state) => state.updateSetting);

  return (
    <>
      <AccentColorPreference
        accentColor={accentColor}
        onAccentColorChange={(value) => updateSetting("accentColor", value)}
      />
      <PreferenceChoice
        label={t("preferences.theme.label")}
        value={theme}
        options={APPEARANCE_THEME_OPTIONS.map(({ labelId, value }) => ({
          label: t(labelId),
          value,
        }))}
        onValueChange={(value) => updateSetting("theme", value)}
      />
      <PreferenceChoice
        label={t("preferences.fileIconStyle.label")}
        description={t("preferences.fileIconStyle.description")}
        value={fileIconStyle}
        options={FILE_ICON_STYLE_OPTIONS.map(({ labelId, value }) => ({
          label: t(labelId),
          value,
        }))}
        onValueChange={(value) => updateSetting("fileIconStyle", value)}
      />
      <DocumentFontPreference
        documentFont={documentFont}
        onDocumentFontChange={(value) => updateSetting("documentFont", value)}
      />
      <PreferenceChoice
        label={t("preferences.textSize.label")}
        description={t("preferences.textSize.description")}
        value={String(textSize)}
        options={DOCUMENT_TEXT_SIZES.map((size) => ({
          label: t("preferences.textSize.option", { size }),
          value: String(size),
        }))}
        onValueChange={(value) => {
          const size = DOCUMENT_TEXT_SIZES.find((candidate) => String(candidate) === value);

          if (size) {
            updateSetting("textSize", size);
          }
        }}
      />
      <PreferenceChoice
        label={t("preferences.lineSpacing.label")}
        description={t("preferences.lineSpacing.description")}
        value={lineSpacing}
        options={LINE_SPACING_OPTIONS.map(({ labelId, value }) => ({
          label: t(labelId),
          value,
        }))}
        onValueChange={(value) => updateSetting("lineSpacing", value)}
      />
      {renderTypographyPreview && (
        <Field>
          <FieldTitle>{t("preferences.typographyPreview.label")}</FieldTitle>
          <div className="rounded-lg border border-border bg-card px-5 py-4">
            {renderTypographyPreview({ font: documentFont, textSize, lineSpacing })}
          </div>
        </Field>
      )}
    </>
  );
}

interface DocumentFontPreferenceProps {
  documentFont: DocumentFont;
  onDocumentFontChange: (documentFont: DocumentFont) => void;
}

function DocumentFontPreference({
  documentFont,
  onDocumentFontChange,
}: DocumentFontPreferenceProps) {
  const { t } = useLocalization();
  const descriptionId = useId();
  const options = DOCUMENT_FONT_OPTIONS.map((option) => ({
    className: option.className,
    label: "labelId" in option ? t(option.labelId) : option.label,
    value: option.value,
  }));

  return (
    <Field
      orientation="responsive"
      className="gap-2 @md/field-group:has-[>[data-slot=field-content]]:items-center"
    >
      <FieldContent>
        <FieldTitle>{t("preferences.documentFont.label")}</FieldTitle>
        <FieldDescription id={descriptionId}>
          {t("preferences.documentFont.description")}
        </FieldDescription>
      </FieldContent>
      <Select
        items={options}
        value={documentFont}
        onValueChange={(value) => {
          if (value) {
            onDocumentFontChange(value);
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="@md/field-group:basis-60"
          aria-label={t("preferences.documentFont.label")}
          aria-describedby={descriptionId}
        >
          <SelectValue>
            {(value: DocumentFont | null) => {
              const option = options.find((candidate) => candidate.value === value);

              return option ? (
                <span className={cn("truncate", option.className)}>{option.label}</span>
              ) : null;
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} className={option.className}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

interface AccentColorPreferenceProps {
  accentColor: AppearanceAccentColor;
  onAccentColorChange: (accentColor: AppearanceAccentColor) => void;
}

function AccentColorPreference({ accentColor, onAccentColorChange }: AccentColorPreferenceProps) {
  const { t } = useLocalization();
  const options = APPEARANCE_ACCENT_COLOR_OPTIONS.map(({ labelId, value }) => ({
    label: t(labelId),
    value,
  }));

  return (
    <Field
      orientation="responsive"
      className="gap-2 @md/field-group:has-[>[data-slot=field-content]]:items-center"
    >
      <FieldContent>
        <FieldTitle>{t("preferences.accentColor.label")}</FieldTitle>
      </FieldContent>
      <Select
        items={options}
        value={accentColor}
        onValueChange={(value) => {
          if (value) {
            onAccentColorChange(value);
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="@md/field-group:basis-60"
          aria-label={t("preferences.accentColor.label")}
        >
          <SelectValue>
            {(value: AppearanceAccentColor | null) => {
              const option = options.find((candidate) => candidate.value === value);

              return option ? (
                <>
                  <AccentColorPreview accentColor={option.value} />
                  <span>{option.label}</span>
                </>
              ) : null;
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                <AccentColorPreview accentColor={option.value} />
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}
