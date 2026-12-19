import { startBaseWorker } from "@univerjs/univer-workspace-editor-presets/base-worker-runtime";

import { loadUniverLicense } from "../../features/univer-license";

void loadUniverLicense().then((license) => {
  startBaseWorker({ license });
});
