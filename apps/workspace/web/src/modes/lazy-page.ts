import { createElement, lazy, Suspense, type ComponentType } from "react";
import { LoadingScreen } from "../shared/ui";

export function lazyPage<P extends object, M extends Record<string, unknown>, K extends keyof M>(
  load: () => Promise<M>,
  exportName: K,
): ComponentType<P> {
  const LazyComponent = lazy(() =>
    load().then((module) => ({ default: module[exportName] as ComponentType<P> })),
  );
  return function LazyModePage(props: P) {
    return createElement(
      Suspense,
      { fallback: createElement(LoadingScreen) },
      createElement(LazyComponent, props),
    );
  };
}
