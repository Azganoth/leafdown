import { useMediaQuery } from "@base-ui/react/unstable-use-media-query";
import { useState } from "react";

export const useBrowserLayout = (hasDocument: boolean, desktop = false) => {
  const compact = useMediaQuery("(width < 48rem)", { noSsr: true });
  const touch = useMediaQuery("(any-pointer: coarse)", { noSsr: true });
  const [browsing, setBrowsing] = useState(false);
  return {
    narrow: !desktop && compact,
    touchControls: !desktop && (compact || touch),
    browsing: !hasDocument || browsing,
    browse: () => setBrowsing(true),
    edit: () => setBrowsing(false),
  };
};
