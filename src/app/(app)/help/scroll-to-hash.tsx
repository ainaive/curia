"use client";

import { useEffect } from "react";
import { hashTarget } from "@/lib/manual/chapters";

/**
 * (app)/loading.tsx puts pages behind a Suspense boundary, so on a direct
 * load the chapter streams in after the browser has already looked for the
 * #fragment and given up. Scroll to it once the content is mounted.
 */
export function ScrollToHash() {
  useEffect(() => {
    const id = hashTarget(window.location.hash);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}
