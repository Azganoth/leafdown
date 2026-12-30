import {
  act,
  cleanup,
  getNodeText,
  renderHook as renderHookWithTestingLibrary,
  render as renderWithTestingLibrary,
  screen,
  type RenderHookOptions,
  type RenderOptions,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { afterEach } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

afterEach(() => {
  cleanup();
});

function Providers({ children }: { children: ReactNode }) {
  // Tests point at a tooltip without waiting out the resting delay; tooltip.test.tsx covers it.
  return <TooltipProvider delay={0}>{children}</TooltipProvider>;
}

const render = (ui: ReactElement, options?: Omit<RenderOptions, "wrapper">) =>
  renderWithTestingLibrary(ui, {
    wrapper: Providers,
    ...options,
  });

const renderWithUser = (ui: ReactElement, options?: Omit<RenderOptions, "wrapper">) => ({
  user: userEvent.setup(),
  ...render(ui, options),
});

const setupUser = (options?: Parameters<typeof userEvent.setup>[0]) => userEvent.setup(options);

const renderHook = <Result, Props>(
  callback: (initialProps: Props) => Result,
  options?: Omit<RenderHookOptions<Props>, "wrapper">,
) =>
  renderHookWithTestingLibrary(callback, {
    wrapper: Providers,
    ...options,
  });

export { act, getNodeText, render, renderHook, renderWithUser, screen, setupUser, waitFor, within };
