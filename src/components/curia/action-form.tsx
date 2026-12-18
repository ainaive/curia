"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useFormAction } from "./use-form-action";

export interface ActionResult {
  ok: boolean;
  message?: string;
}

/** "Nothing submitted yet": distinguished by reference from every action result. */
const INITIAL: ActionResult = { ok: true };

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
  const { state, pending, onSubmit, formAction } = useFormAction<ActionResult>(action, INITIAL);
  const ref = useRef<HTMLFormElement>(null);
  // The last state the effects below have handled. Skipping the initial one
  // matters: resetting on mount would wipe anything typed into the
  // server-rendered form before hydration finished loading.
  const handled = useRef<ActionResult>(INITIAL);
  useEffect(() => {
    // Runs only after hydration. E2E tests use this to avoid typing into a
    // server-rendered form that React is about to replace.
    ref.current?.setAttribute("data-hydrated", "true");
  }, []);
  useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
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
