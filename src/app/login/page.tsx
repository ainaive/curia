import type { Metadata } from "next";
import { Suspense } from "react";
import { CuriaMark } from "@/components/curia/logo";
import { Button } from "@/components/ui/button";
import { signInWithAtomgit } from "./actions";

export const metadata: Metadata = { title: "登录" };

const ERRORS: Record<string, string> = {
  unable_to_get_user_info: "登录失败：无法读取 AtomGit 账号信息，或你的账号不在组织内。",
  access_denied: "你取消了 AtomGit 授权。",
  start_failed: "无法发起 AtomGit 登录，请稍后重试。",
};

async function LoginForm({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : null;
  const next = typeof params.next === "string" ? params.next : "";
  return (
    <form action={signInWithAtomgit} className="flex flex-col gap-4">
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {ERRORS[error] ?? `登录失败（${error}）`}
        </p>
      )}
      <input type="hidden" name="next" value={next} />
      <Button type="submit" size="lg" className="h-11 w-full text-base">
        使用 AtomGit 账号登录
      </Button>
    </form>
  );
}

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <main className="flex flex-1 items-center justify-center bg-nav p-6">
      <div className="w-full max-w-sm rounded-xl bg-card p-8 shadow-xl">
        <div className="mb-8 flex items-center gap-3">
          <CuriaMark size={36} />
          <div>
            <h1 className="text-xl leading-6 font-bold">Curia</h1>
            <p className="text-sm text-muted-foreground">AtomGit 需求评审</p>
          </div>
        </div>
        <p className="mb-6 text-sm leading-6 text-muted-foreground">
          提交对 AtomGit 平台的需求，跟踪评审、排期与交付进度。仅限组织成员登录。
        </p>
        <Suspense fallback={<div className="h-11" />}>
          <LoginForm searchParams={props.searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
