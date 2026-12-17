import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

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
