import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

function Collapsible({ ...props }: CollapsiblePrimitive.Root.Props) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

function CollapsibleTrigger({ ...props }: CollapsiblePrimitive.Trigger.Props) {
  return <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props} />;
}

function CollapsibleContent({ ...props }: CollapsiblePrimitive.Panel.Props) {
  return <CollapsiblePrimitive.Panel data-slot="collapsible-content" {...props} />;
}

interface NativeDisclosureProps extends ComponentProps<"details"> {
  summary: ReactNode;
  summaryClassName?: string;
}

function NativeDisclosure({
  summary,
  summaryClassName,
  children,
  ...props
}: NativeDisclosureProps) {
  return (
    <details data-slot="native-disclosure" {...props}>
      <summary
        className={cn(
          "cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-ring",
          summaryClassName,
        )}
      >
        {summary}
      </summary>
      {children}
    </details>
  );
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent, NativeDisclosure };
