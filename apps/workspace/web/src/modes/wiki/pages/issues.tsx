import { IssueList } from "../../../features/issues/issue-list";
import { IssueDetail } from "../../../features/issues/issue-detail";
import type { IssuePageProps, IssueListPageProps, IssueDetailPageProps } from "../../page.types";
import { PageContent } from "../../../shared/ui";

export function WikiIssueLayout({ children }: IssuePageProps) {
  return <PageContent>{children}</PageContent>;
}

export function WikiIssueListPage(props: IssueListPageProps) {
  return (
    <WikiIssueLayout {...(props.spaceId ? { spaceId: props.spaceId } : {})}>
      <IssueList {...props} presentation="standard" />
    </WikiIssueLayout>
  );
}

export function WikiIssueDetailPage(props: IssueDetailPageProps) {
  return (
    <WikiIssueLayout spaceId={props.spaceId} crumb={`#${props.number}`}>
      <IssueDetail {...props} presentation="standard" />
    </WikiIssueLayout>
  );
}
