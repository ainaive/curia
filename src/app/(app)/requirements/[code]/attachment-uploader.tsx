"use client";

import { upload } from "@vercel/blob/client";
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { addAttachmentAction } from "../actions";

const MAX_BYTES = 20 * 1024 * 1024;

export function AttachmentUploader({
  requirementId,
  enabled,
}: {
  requirementId: string;
  enabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!enabled) {
    return (
      <p className="text-xs text-muted-foreground">附件存储未配置（BLOB_READ_WRITE_TOKEN）。</p>
    );
  }
  return (
    <div>
      <input
        ref={input}
        type="file"
        className="sr-only"
        aria-label="上传附件"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          if (file.size > MAX_BYTES) {
            toast.error("单个文件不能超过 20 MB");
            return;
          }
          setBusy(true);
          try {
            const blob = await upload(`requirements/${requirementId}/${file.name}`, file, {
              access: "private",
              handleUploadUrl: "/api/blob/upload",
            });
            const result = await addAttachmentAction({
              requirementId,
              url: blob.url,
              pathname: blob.pathname,
              name: file.name,
              size: file.size,
              contentType: file.type || null,
            });
            if (!result.ok) toast.error(result.message ?? "上传失败");
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "上传失败");
          } finally {
            setBusy(false);
          }
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline disabled:opacity-50"
      >
        <Upload className="size-4" aria-hidden />
        {busy ? "上传中…" : "上传附件（图片、PDF、文档，≤ 20 MB）"}
      </button>
    </div>
  );
}
