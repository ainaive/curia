"use server";

import { redirect } from "next/navigation";
import { ATOMGIT_PROVIDER, auth } from "@/lib/auth/auth";

/** Only same-origin paths may be used as the post-login destination. */
function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === "string" ? value : "";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/requirements";
}

export async function signInWithAtomgit(formData: FormData) {
  const result = await auth.api.signInSocial({
    body: {
      provider: ATOMGIT_PROVIDER,
      callbackURL: safeNext(formData.get("next")),
      errorCallbackURL: "/login",
    },
  });
  if (!result?.url) redirect("/login?error=start_failed");
  redirect(result.url);
}
