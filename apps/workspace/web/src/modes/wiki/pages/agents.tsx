import { useI18n } from "../../../shared/i18n";

export function WikiAgentsPage() {
  const { t } = useI18n();
  return <p className="p-6">{t("agentsRepositoryOnly")}</p>;
}
