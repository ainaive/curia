import { expect, test } from "@playwright/test";
import { signIn, waitForHydratedForm } from "./helpers";

test.describe.configure({ mode: "serial" });

test("a submission before hydration still posts to the server action", async ({ browser }) => {
  const signedIn = await signIn(browser, "wanglei");
  const state = await signedIn.context().storageState();
  const ctx = await browser.newContext({ storageState: state });
  // Leave the server-rendered HTML in place but prevent React from hydrating.
  await ctx.route(/\.js(\?.*)?$/, (route) => route.abort());
  const page = await ctx.newPage();
  let posted = false;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.method() === "POST") posted = true;
  });

  await page.goto("/requirements/new");
  await page.getByLabel("需求标题").fill("未水合提交不泄露标题");
  await page.getByLabel("需求描述").fill("未水合提交保留描述");
  await page.getByRole("button", { name: "提交需求" }).click();

  await expect(page.getByText("请检查标红的字段")).toBeVisible();
  expect(posted).toBe(true);
  expect(new URL(page.url()).search).toBe("");
  await expect(page.getByLabel("需求标题")).toHaveValue("未水合提交不泄露标题");
  await expect(page.getByLabel("需求描述")).toHaveValue("未水合提交保留描述");
});

test("an ActionForm keeps input typed before hydration", async ({ browser }) => {
  const signedIn = await signIn(browser, "admin");
  const state = await signedIn.context().storageState();
  const ctx = await browser.newContext({ storageState: state });
  const page = await ctx.newPage();
  // Hold the JavaScript back until the form has been filled in, so hydration
  // happens after typing instead of the test racing it.
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await ctx.route(/\.js(\?.*)?$/, async (route) => {
    await held;
    await route.continue();
  });

  await page.goto("/admin/product-lines", { waitUntil: "domcontentloaded" });
  await page.locator("#new-product-line").fill("EarlyProduct");
  release();
  await waitForHydratedForm(
    page.locator("form").filter({ has: page.locator("#new-product-line") }),
  );
  await expect(page.locator("#new-product-line")).toHaveValue("EarlyProduct");
});
