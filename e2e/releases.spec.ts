import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

test("a failed release edit reports the error instead of saving silently", async ({ browser }) => {
  const admin = await signIn(browser, "admin");
  await admin.goto("/releases");
  const release = admin.locator("section", { has: admin.getByRole("heading", { name: "v3.8" }) });
  const date = release.getByLabel("发布日期");
  await expect(date).toHaveValue("2027-01-22");
  await date.fill("");
  await release.getByRole("button", { name: "保存" }).click();

  await expect(release.getByRole("alert")).toContainText("请填写发布日期");
  await admin.reload();
  await expect(
    admin
      .locator("section", { has: admin.getByRole("heading", { name: "v3.8" }) })
      .getByLabel("发布日期"),
  ).toHaveValue("2027-01-22");
});
