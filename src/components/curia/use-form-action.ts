"use client";

import { startTransition, useActionState, type FormEvent } from "react";

/**
 * Binds a form to a server action while keeping what the user typed when the
 * action fails.
 *
 * React 19 resets a `<form action={fn}>`'s native fields as soon as the action
 * starts, so a validation error leaves the user with an empty form and they
 * have to type everything again. Submitting through `onSubmit` and a transition
 * opts out of that reset: fields keep their values on failure, and the caller
 * clears them after success if it wants to.
 *
 * Pass `onSubmit` to the form and use `state`/`pending` for errors and busy UI.
 */
export function useFormAction<State>(
  action: (prev: Awaited<State>, form: FormData) => State | Promise<State>,
  initialState: Awaited<State>,
) {
  const [state, dispatch, pending] = useActionState<State, FormData>(action, initialState);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    // Keep the clicked submit button's name/value (e.g. a form's `intent`),
    // which the native `action` path includes automatically.
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(form, submitter);
    startTransition(() => dispatch(formData));
  }

  return { state, pending, onSubmit };
}
