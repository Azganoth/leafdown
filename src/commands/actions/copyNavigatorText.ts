import { notifyOperationFailure } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { notifySuccess } from "@/lib/toast";

export const copyNavigatorText = async (text: string, format: "path" | "text") => {
  try {
    const clipboard = navigator.clipboard;

    if (!clipboard?.writeText) {
      throw new Error("Clipboard is unavailable.");
    }

    await clipboard.writeText(text);
    notifySuccess(
      t(format === "path" ? "commands.navigator.pathCopied" : "commands.navigator.textCopied"),
    );
  } catch (error) {
    notifyOperationFailure(
      t(
        format === "path"
          ? "commands.navigator.copyPathFailed"
          : "commands.navigator.copyTextFailed",
      ),
      error,
      "copyNavigatorText",
    );
  }
};
