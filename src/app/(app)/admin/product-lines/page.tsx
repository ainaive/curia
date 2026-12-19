import type { Metadata } from "next";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/session";
import { listProductLines } from "@/server/queries";
import { createProductLineAction, renameProductLineAction } from "../actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "产品线" };

const inputCls = "h-9 rounded-lg border border-input bg-card px-2.5 text-sm";

export default async function ProductLinesPage() {
  await requireAdmin();
  const productLines = await listProductLines();
  return (
    <>
      <PageHeader help="admin#产品线" crumbs={[{ label: "管理" }, { label: "产品线" }]} />
      <PageBody>
        <PageTitle
          title="产品线"
          description="在「社区与接口人」中为社区选择产品线。社区提出的所有需求都归入该产品线。"
          actions={
            <ActionForm action={createProductLineAction} className="flex gap-2">
              <label className="sr-only" htmlFor="new-product-line">
                产品线名称
              </label>
              <input
                id="new-product-line"
                name="name"
                placeholder="新产品线名称"
                className={inputCls}
              />
              <Button type="submit" className="h-9">
                新建产品线
              </Button>
            </ActionForm>
          }
        />
        <div className="grid gap-4 lg:grid-cols-2">
          {productLines.map((productLine) => (
            <section key={productLine.id} className="rounded-xl border bg-card p-5">
              <ActionForm
                action={renameProductLineAction}
                resetOnSuccess={false}
                className="flex items-center gap-2"
              >
                <input type="hidden" name="id" value={productLine.id} />
                <label className="sr-only" htmlFor={`product-line-${productLine.id}`}>
                  产品线名称
                </label>
                <input
                  id={`product-line-${productLine.id}`}
                  name="name"
                  defaultValue={productLine.name}
                  className="h-9 flex-1 rounded-lg border border-transparent bg-transparent px-1 text-base font-semibold hover:border-input focus:border-input"
                />
                <Button type="submit" variant="ghost" size="sm">
                  重命名
                </Button>
              </ActionForm>
            </section>
          ))}
          {productLines.length === 0 && (
            <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              还没有产品线。创建后，可在「社区与接口人」中为社区选择。
            </p>
          )}
        </div>
      </PageBody>
    </>
  );
}
