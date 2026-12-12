import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { requireUser } from "@/lib/auth/session";

export default async function RequirementsPage() {
  const user = await requireUser();
  return (
    <>
      <PageHeader crumbs={[{ label: "工作台" }, { label: "需求列表" }]} />
      <PageBody>
        <PageTitle title="需求列表" description={`你好，${user.name}`} />
      </PageBody>
    </>
  );
}
