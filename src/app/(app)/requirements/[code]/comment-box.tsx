"use client";

import { useEffect, useRef } from "react";
import { useFormAction } from "@/components/curia/use-form-action";
import { Button } from "@/components/ui/button";
import { commentAction, type FormState } from "../actions";

export function CommentBox({ id }: { id: string }) {
  const { state, pending, onSubmit, formAction } = useFormAction<FormState>(commentAction, {
    ok: true,
  });
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);
  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <label htmlFor="comment-body" className="sr-only">
        发表评论
      </label>
      <textarea
        id="comment-body"
        name="body"
        rows={3}
        placeholder="支持 Markdown 发表评论"
        className="w-full rounded-lg border border-input bg-card p-3 text-sm leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {!state.ok && state.message && <p className="text-sm text-destructive">{state.message}</p>}
      <Button type="submit" disabled={pending} className="self-end">
        发表评论
      </Button>
    </form>
  );
}
