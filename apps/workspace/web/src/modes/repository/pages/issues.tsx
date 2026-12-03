import { RepositoryIssueList } from "../issues/repository-issue-list";
import { IssueDetail } from "../../../features/issues/issue-detail";
import type { IssuePageProps, IssueListPageProps, IssueDetailPageProps } from "../../page.types";

export function RepositoryIssueLayout({ crumb, children }: IssuePageProps) {
  return crumb ? <div className="rd-issue-page">{children}</div> : <>{children}</>;
}

export function RepositoryIssueListPage(props: IssueListPageProps) {
  return (
    <RepositoryIssueLayout {...(props.spaceId ? { spaceId: props.spaceId } : {})}>
      <RepositoryIssueList {...props} />
    </RepositoryIssueLayout>
  );
}

export function RepositoryIssueDetailPage(props: IssueDetailPageProps) {
  return (
    <RepositoryIssueLayout spaceId={props.spaceId} crumb={`#${props.number}`}>
      <IssueDetail {...props} presentation="compact" />
    </RepositoryIssueLayout>
  );
}
