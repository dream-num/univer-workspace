import type { ILanguagePack } from "@univerjs/core";
import type { IPresetPlugin } from "@univerjs/presets";
import embedUICssUrl from "@univerjs-pro/embed-ui/lib/index.css?url";
import type { AppLanguage } from "../../shared/i18n";

export interface LoadedEmbedUI {
  readonly plugin: IPresetPlugin;
  readonly locale: ILanguagePack;
}

export interface EditorAssetPreloadOptions {
  readonly language: AppLanguage;
  readonly embedUI: boolean;
  readonly editHistoryLocale: boolean;
  readonly docHistoryLocale: boolean;
}

let embedUICorePromise: Promise<typeof import("@univerjs-pro/embed-ui")> | null =
  null;
let embedUICssPromise: Promise<void> | null = null;
const embedUILocalePromises = new Map<AppLanguage, Promise<ILanguagePack>>();
const collaborationLocalePromises = new Map<
  AppLanguage,
  Promise<ILanguagePack[]>
>();
const editHistoryLocalePromises = new Map<AppLanguage, Promise<ILanguagePack>>();
const docHistoryLocalePromises = new Map<AppLanguage, Promise<ILanguagePack>>();

function loadEmbedUICore() {
  if (!embedUICorePromise) {
    const request = import("@univerjs-pro/embed-ui");
    embedUICorePromise = request;
    void request.catch(() => {
      if (embedUICorePromise === request) embedUICorePromise = null;
    });
  }
  return embedUICorePromise;
}

function loadEmbedUICss(): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  if (!embedUICssPromise) {
    // Load via an explicit <link> rather than a dynamic CSS import so that a
    // transient network failure removes the broken link and allows subsequent
    // editor mounts to retry (Vite's preload helper marks failed CSS URLs seen).
    const request = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLLinkElement>(
        'link[rel="stylesheet"][data-embed-ui-css="true"]'
      );
      if (existing) {
        if (existing.sheet) {
          resolve();
          return;
        }
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener(
          "error",
          () => {
            existing.remove();
            reject(new Error(`Unable to load stylesheet: ${embedUICssUrl}`));
          },
          { once: true }
        );
        return;
      }
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = embedUICssUrl;
      link.dataset.embedUiCss = "true";
      link.addEventListener("load", () => resolve(), { once: true });
      link.addEventListener(
        "error",
        () => {
          link.remove();
          reject(new Error(`Unable to load stylesheet: ${embedUICssUrl}`));
        },
        { once: true }
      );
      document.head.append(link);
    });
    embedUICssPromise = request;
    void request.catch(() => {
      if (embedUICssPromise === request) embedUICssPromise = null;
    });
  }
  return embedUICssPromise;
}

function loadCachedLocale<T>(
  cache: Map<AppLanguage, Promise<T>>,
  language: AppLanguage,
  factory: () => Promise<T>
): Promise<T> {
  const existing = cache.get(language);
  if (existing) return existing;
  const request = factory();
  cache.set(language, request);
  void request.catch(() => {
    if (cache.get(language) === request) cache.delete(language);
  });
  return request;
}

function loadEmbedUILocale(language: AppLanguage): Promise<ILanguagePack> {
  return loadCachedLocale(embedUILocalePromises, language, async () => {
    const mod =
      language === "zh-CN"
        ? await import("@univerjs-pro/embed-ui/locale/zh-CN")
        : await import("@univerjs-pro/embed-ui/locale/en-US");
    return mod.default as ILanguagePack;
  });
}

export async function loadEmbedUI(
  language: AppLanguage
): Promise<LoadedEmbedUI> {
  const [{ UniverEmbedUIPlugin }, locale] = await Promise.all([
    loadEmbedUICore(),
    loadEmbedUILocale(language),
    loadEmbedUICss(),
  ]);
  return {
    plugin: UniverEmbedUIPlugin,
    locale,
  };
}

export function loadCollaborationLocales(
  language: AppLanguage
): Promise<ILanguagePack[]> {
  return loadCachedLocale(collaborationLocalePromises, language, async () => {
    const [clientLocale, uiLocale] = await Promise.all(
      language === "zh-CN"
        ? [
            import("@univerjs-pro/collaboration-client/locale/zh-CN"),
            import("@univerjs-pro/collaboration-client-ui/locale/zh-CN"),
          ]
        : [
            import("@univerjs-pro/collaboration-client/locale/en-US"),
            import("@univerjs-pro/collaboration-client-ui/locale/en-US"),
          ]
    );
    return [
      clientLocale.default as ILanguagePack,
      uiLocale.default as ILanguagePack,
    ];
  });
}

export function loadEditHistoryLocale(
  language: AppLanguage
): Promise<ILanguagePack> {
  return loadCachedLocale(editHistoryLocalePromises, language, async () => {
    const mod =
      language === "zh-CN"
        ? await import("@univerjs-pro/edit-history-ui/locale/zh-CN")
        : await import("@univerjs-pro/edit-history-ui/locale/en-US");
    return mod.default as ILanguagePack;
  });
}

export function loadDocHistoryLocale(
  language: AppLanguage
): Promise<ILanguagePack> {
  return loadCachedLocale(docHistoryLocalePromises, language, async () => {
    const mod =
      language === "zh-CN"
        ? await import("@univerjs-pro/docs-history-ui/locale/zh-CN")
        : await import("@univerjs-pro/docs-history-ui/locale/en-US");
    return mod.default as ILanguagePack;
  });
}

export function preloadEditorAssets(options: EditorAssetPreloadOptions): void {
  void loadCollaborationLocales(options.language).catch(() => undefined);
  if (options.embedUI) {
    void loadEmbedUI(options.language).catch(() => undefined);
  }
  if (options.editHistoryLocale) {
    void loadEditHistoryLocale(options.language).catch(() => undefined);
  }
  if (options.docHistoryLocale) {
    void loadDocHistoryLocale(options.language).catch(() => undefined);
  }
}
