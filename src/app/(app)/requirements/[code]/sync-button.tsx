"use client";

import { RefreshCw } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";
import { syncNowAction } from "../actions";

export function SyncButton({ requirementId }: { requirementId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await syncNowAction(requirementId);
          if (r.ok) toast.success(r.message ?? "已同步");
          else toast.error(r.message ?? "同步失败");
        })
      }
      className="inline-flex items-center gap-1 text-sm text-primary hover:underline disabled:opacity-50"
    >
      <RefreshCw className={`size-3.5 ${pending ? "animate-spin" : ""}`} aria-hidden />
      立即同步
    </button>
  );
}
