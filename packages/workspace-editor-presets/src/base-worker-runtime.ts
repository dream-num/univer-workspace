import { UniverRemoteBasesPlugin } from "@univerjs-pro/bases/worker";
import { UniverRemoteBaseDashboardPlugin } from "@univerjs-pro/bases-dashboard/worker";
import { UniverProFormulaEnginePlugin } from "@univerjs-pro/engine-formula/worker";
import { UniverLicensePlugin } from "@univerjs-pro/license";
import { LocaleType, Univer } from "@univerjs/core";
import { UniverRPCWorkerThreadPlugin } from "@univerjs/rpc/worker";

export function startBaseWorker(options?: { readonly license?: string }): Univer {
  const univer = new Univer({
    locale: LocaleType.EN_US,
  });

  if (options?.license) {
    univer.registerPlugin(UniverLicensePlugin, {
      license: options.license,
    });
  }
  univer.registerPlugin(UniverProFormulaEnginePlugin);
  univer.registerPlugin(UniverRemoteBasesPlugin);
  univer.registerPlugin(UniverRemoteBaseDashboardPlugin);
  univer.registerPlugin(UniverRPCWorkerThreadPlugin);

  (globalThis as typeof globalThis & { univer: Univer }).univer = univer;
  return univer;
}
