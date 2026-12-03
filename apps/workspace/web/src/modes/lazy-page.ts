import { createElement, lazy, Suspense, useState, type ComponentType } from "react";
import { LoadingScreen, Spinner } from "../shared/ui";
import { useIsInsideWorkspaceShell } from "./workspace-shell-context";

export type LazyPageComponent<P extends object> = ComponentType<P> & {
  readonly preload: () => Promise<void>;
};

function PageLoadingFallback() {
  if (useIsInsideWorkspaceShell()) {
    return createElement(
      "div",
      { className: "grid min-h-40 flex-1 place-items-center" },
      createElement(Spinner, { className: "size-6 text-brand-600" }),
    );
  }
  return createElement(LoadingScreen);
}

export function lazyPage<P extends object, M extends Record<string, unknown>, K extends keyof M>(
  load: () => Promise<M>,
  exportName: K,
): LazyPageComponent<P> {
  let Resolved: ComponentType<P> | undefined;
  let pending: Promise<{ default: ComponentType<P> }> | undefined;
  const loadComponent = () => {
    pending ??= load()
      .then((module) => {
        Resolved = module[exportName] as ComponentType<P>;
        return { default: Resolved };
      })
      .catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
    return pending;
  };
  const LazyComponent = lazy(loadComponent);

  function LazyModePage(props: P) {
    // Capture the resolved component once per mount so preloaded pages render
    // synchronously without suspending and in-flight pages never remount on resolve.
    const [Component] = useState<ComponentType<P>>(() => Resolved ?? LazyComponent);
    return createElement(
      Suspense,
      { fallback: createElement(PageLoadingFallback) },
      createElement(Component, props),
    );
  }
  LazyModePage.preload = async () => {
    await loadComponent();
  };
  return LazyModePage;
}
