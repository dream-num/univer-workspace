import { Globe, LockKeyhole } from "lucide-react";
import { useI18n } from "../../shared/i18n";
import { Badge } from "../../shared/ui";
import { cn } from "../../shared/utils/cn";

export function SpaceVisibilityBadge({
  publicRead,
  showIcon = true,
  className,
}: {
  readonly publicRead: boolean;
  readonly showIcon?: boolean;
  readonly className?: string;
}) {
  const { t } = useI18n();
  return (
    <Badge
      variant={publicRead ? "brand" : "outline"}
      className={cn(showIcon && "gap-1", className)}
    >
      {showIcon ? (
        publicRead ? (
          <Globe className="size-3" aria-hidden="true" />
        ) : (
          <LockKeyhole className="size-3" aria-hidden="true" />
        )
      ) : null}
      {t(publicRead ? "publicReadBadge" : "privateBadge")}
    </Badge>
  );
}
