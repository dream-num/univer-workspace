import { UniverCliIcon } from "@univerjs/icons";
import type { AppLanguage } from "../../shared/i18n";

export const BRAND = "OfficeLab";
export const OFFICELAB_GITHUB_URL = "https://github.com/dream-num/officelab";
export const UNIVER_SDK_URLS: Record<AppLanguage, string> = {
  "zh-CN": "https://univer.ai/zh-CN/?utm_source=officelab&utm_medium=powered_by&utm_content=header",
  "en-US": "https://univer.ai/?utm_source=officelab&utm_medium=powered_by&utm_content=header",
};

export function OfficeLabMark({ className }: { readonly className?: string }) {
  return <UniverCliIcon aria-hidden="true" className={className} />;
}
