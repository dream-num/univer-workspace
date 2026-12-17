import { startBaseWorker } from "@univerjs/univer-workspace-editor-presets/base-worker-runtime";

import { resolveUniverLicense } from "../../features/univer-license";

startBaseWorker({ license: resolveUniverLicense() });
