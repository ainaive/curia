import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("the manual is one click away, from the sidebar and from each page", async ({ browser }) => {
  const page = await signIn(browser, "wanglei");

  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "帮助" })
    .click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.getByRole("heading", { level: 1, name: "帮助中心" })).toBeVisible();

  // A cross-link inside a chapter lands on the other chapter's heading.
  await page
    .getByRole("navigation", { name: "手册章节" })
    .getByRole("link", { name: "常见问题" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "常见问题" })).toBeVisible();
  await page.locator("article").getByRole("link", { name: "谁可以编辑" }).click();
  await expect(page).toHaveURL(/\/help\/submit#/);
  await expect(page.getByRole("heading", { name: "谁可以编辑" })).toBeInViewport();

  // Each page's header links to the part of the manual that explains it,
  // and a deep link opened directly still scrolls to its heading.
  await page.goto("/requirements");
  await page.getByRole("link", { name: "帮助：提交与跟踪需求" }).click();
  await expect(page).toHaveURL(/\/help\/submit#/);
  await expect(page.getByRole("heading", { level: 2, name: "需求列表" })).toBeInViewport();
  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "需求列表" })).toBeInViewport();
});
