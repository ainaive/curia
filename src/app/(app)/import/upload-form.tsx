"use client";

import { FileSpreadsheet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export function UploadForm({ teams }: { teams: { id: string; name: string }[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState("");
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    ref.current?.setAttribute("data-hydrated", "true");
  }, []);

  return (
    <form
      ref={ref}
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          const res = await fetch("/api/import/upload", {
            method: "POST",
            body: new FormData(e.currentTarget),
          });
          const body = (await res.json()) as { id?: string; error?: string };
          if (!res.ok || !body.id) throw new Error(body.error ?? "上传失败");
          router.push(`/import/${body.id}`);
        } catch (err) {
          setError(err instanceof Error ? err.message : "上传失败");
          setBusy(false);
        }
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        导入到社区
        <select
          name="communityId"
          defaultValue={teams[0]?.id}
          className="h-10 rounded-lg border border-input bg-card px-3 text-sm"
        >
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <span className="text-xs font-normal text-muted-foreground">
          表格中没有「社区」列时，所有行都归入该社区。
        </span>
      </label>
      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-input bg-subtle px-6 py-10 text-center hover:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <FileSpreadsheet className="size-8 text-primary" aria-hidden />
        <span className="text-sm font-medium">
          {fileName || "选择 Excel 文件（.xlsx，≤ 4 MB）"}
        </span>
        <span className="text-xs text-muted-foreground">第一行为表头，单次最多 1000 行</span>
        <input
          type="file"
          name="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          required
          className="sr-only"
          onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy} className="h-10 self-end">
        {busy ? "解析中…" : "上传并识别字段"}
      </Button>
    </form>
  );
}
