"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useFormAction } from "./use-form-action";

export interface ActionResult {
  ok: boolean;
  message?: string;
}

/**
 * A <form> bound to a server action returning { ok, message }: shows errors
 * inline, toasts success messages, and resets itself after success.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess = true,
}: {
  action: (prev: ActionResult, form: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const { state, pending, onSubmit, formAction } = useFormAction<ActionResult>(action, {
    ok: true,
  });
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok && state.message) toast.success(state.message);
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={formAction}
      onSubmit={onSubmit}
      className={className}
      aria-busy={pending}
    >
      {children}
      {!state.ok && state.message && (
        <p role="alert" className="basis-full text-sm text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}
