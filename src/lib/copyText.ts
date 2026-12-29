import { useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import { notifyError } from "@/lib/toast";

export const COPY_CONFIRMATION_MS = 1600;

export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    notifyError(t("commands.navigator.copyTextFailed"));
    return false;
  }
};

export const useCopyText = () => {
  const [confirmation, setConfirmation] = useState<{ text: string } | null>(null);
  useEffect(() => {
    if (!confirmation) return;
    const id = window.setTimeout(() => setConfirmation(null), COPY_CONFIRMATION_MS);
    return () => window.clearTimeout(id);
  }, [confirmation]);
  return {
    copied: confirmation?.text,
    copy: async (text: string) => {
      if (await copyText(text)) setConfirmation({ text });
    },
  };
};
