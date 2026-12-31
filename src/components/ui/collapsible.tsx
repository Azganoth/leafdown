import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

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

interface DisclosureProps {
  label: ReactNode;
  children: ReactNode;
  className?: string;
  triggerClassName?: string;
  defaultOpen?: boolean;
}

function Disclosure({
  label,
  children,
  className,
  triggerClassName,
  defaultOpen,
}: DisclosureProps) {
  return (
    <Collapsible className={className} defaultOpen={defaultOpen}>
      <CollapsibleTrigger
        className={cn(
          "group flex w-full cursor-pointer items-start gap-1 rounded-sm text-start focus-visible:outline-2 focus-visible:outline-ring",
          triggerClassName,
        )}
      >
        <ChevronRightIcon
          aria-hidden
          className="mt-1 size-3 shrink-0 group-aria-expanded:rotate-90 rtl:rotate-180 rtl:group-aria-expanded:rotate-90"
        />
        <span>{label}</span>
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>{children}</CollapsibleContent>
    </Collapsible>
  );
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent, Disclosure };
