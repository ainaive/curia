import { expect, type Browser, type Locator, type Page } from "@playwright/test";

export const FAKE_URL = "http://localhost:4110";

/** Signs in through the fake AtomGit OAuth screen in a fresh browser context. */
export async function signIn(browser: Browser, login: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("button", { name: "使用 AtomGit 账号登录" }).click();
  await page.locator(`a[data-login="${login}"]`).click();
  await expect(page).toHaveURL(/\/requirements$/);
  return page;
}

export async function resetFakeAtomgit() {
  await fetch(`${FAKE_URL}/__fake/reset`, { method: "POST" });
}

export async function fakeState(): Promise<{
  issues: { repo: string; number: number; state: string; title: string }[];
  hooks: { repo: string; url: string }[];
}> {
  return (await fetch(`${FAKE_URL}/__fake/state`)).json();
}

export async function closeIssue(repo: string, number: number) {
  const res = await fetch(`${FAKE_URL}/__fake/issues/${repo}/${number}/state`, {
    method: "POST",
    body: JSON.stringify({ state: "closed" }),
  });
  expect(res.ok).toBe(true);
}

/** Wait for a form or dialog trigger to hydrate (each marks itself once React runs). */
export async function waitForHydratedForm(form: Locator): Promise<void> {
  await expect(form).toHaveAttribute("data-hydrated", "true");
}

/**
 * Waits briefly for an element that cleanup may or may not find (a server
 * reset can remove it), returning whether it turned up. Unlike isVisible(),
 * this lets a streaming page finish rendering before concluding it is absent.
 */
export async function appearsWithin(locator: Locator, timeout = 5_000): Promise<boolean> {
  try {
    await expect(locator).toBeVisible({ timeout });
    return true;
  } catch {
    return false;
  }
}
