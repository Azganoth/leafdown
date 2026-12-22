import { useLayoutEffect, useRef } from "react";

export function useFolderSearchDisclosure(open: boolean, onOpenChange: (open: boolean) => void) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shouldMoveFocus = useRef(false);

  useLayoutEffect(() => {
    if (shouldMoveFocus.current) {
      shouldMoveFocus.current = false;
      (open ? inputRef : triggerRef).current?.focus({ preventScroll: true });
    }
  }, [open]);

  const setExpanded = (expanded: boolean) => {
    if (expanded !== open) {
      shouldMoveFocus.current = true;
      onOpenChange(expanded);
    }
  };

  return { inputRef, triggerRef, setExpanded };
}
