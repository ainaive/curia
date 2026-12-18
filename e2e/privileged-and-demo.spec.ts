import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

const TITLE = "Issue 支持批量修改标签";

test("a RAT member files for another team, straight into review", async ({ browser }) => {
  // linxiaowen is a RAT member in 平台架构部, filing for 支付中台.
  const rat = await signIn(browser, "linxiaowen");
  await rat.goto("/requirements/new");
  await rat.getByLabel("所属社区").selectOption({ label: "支付中台" });
  await expect(rat.getByText("提交后无需接口人确认，直接进入 RAT 待评审池")).toBeVisible();
  await rat.getByLabel("代谁提交").fill("支付中台 王磊");
  await rat.getByLabel("需求标题").fill(TITLE);
  await rat.getByLabel("期望交付日期").fill("2027-03-01");
  await rat.getByText("新功能").click();
  await rat.getByRole("radiogroup", { name: "业务价值" }).getByText("中等").click();
  await rat.getByText("本团队").click();
  await rat.getByRole("radiogroup", { name: "紧急程度" }).getByText("低").click();
  await rat.getByRole("button", { name: "提交需求" }).click();
  await expect(rat).toHaveURL(/\/requirements\/CUR-\d{4}$/);
  await expect(rat.getByText("待评审").first()).toBeVisible();
  await expect(rat.getByText("提交（RAT/管理员代提，免确认）")).toBeVisible();
  await expect(rat.getByText("（代 支付中台 王磊）")).toBeVisible();

  const liaison = await signIn(browser, "chenjing");
  await liaison.goto("/notifications");
  await expect(liaison.getByText(`RAT/管理员为你的社区提交了需求`).first()).toBeVisible();

  // Leave the review pool as other specs expect it.
  await rat.getByRole("button", { name: "撤回" }).click();
  await rat.getByRole("dialog").getByRole("button", { name: "确定" }).click();
  await expect(rat.getByText("已撤回").first()).toBeVisible();
});

test("an admin generates and clears the demo data", async ({ browser }) => {
  const admin = await signIn(browser, "admin");
  await admin.goto("/admin/settings");
  // A failed earlier attempt (CI retries once) can leave the data behind,
  // which disables the generate button.
  if (await admin.getByText(/当前已有演示数据/).isVisible()) {
    await admin.getByLabel(/同时删除演示社区下的所有需求/).check();
    await admin.getByRole("button", { name: "清除演示数据" }).click();
    await expect(admin.getByText("当前没有演示数据。")).toBeVisible();
  }
  await admin.getByRole("button", { name: "生成演示数据" }).click();
  await expect(admin.getByText("已生成 17 条演示需求")).toBeVisible({ timeout: 30_000 });
  await expect(admin.getByText(/当前已有演示数据/)).toBeVisible();

  await admin.goto(`/requirements?q=${encodeURIComponent("密钥泄露")}`);
  await expect(admin.getByRole("link", { name: "推送时检测密钥泄露并拦截" })).toBeVisible();

  await admin.goto("/admin/settings");
  await admin.getByLabel(/同时删除演示社区下的所有需求/).check();
  await admin.getByRole("button", { name: "清除演示数据" }).click();
  await expect(admin.getByText(/已清除演示数据（17 条需求）/)).toBeVisible();
  await expect(admin.getByText("当前没有演示数据。")).toBeVisible();
});

test("an admin action form keeps its input when the action fails", async ({ browser }) => {
  const admin = await signIn(browser, "admin");
  await admin.goto("/admin/communities");
  const login = admin.locator('input[name="login"]').first();
  await login.fill("@no-such-user");
  await admin.getByRole("button", { name: "添加成员" }).first().click();
  await expect(admin.getByText(/找不到用户 @no-such-user/)).toBeVisible();
  await expect(login).toHaveValue("@no-such-user");
});

test("only admins follow the old teams bookmark", async ({ browser }) => {
  const member = await signIn(browser, "wanglei");
  await member.goto("/admin/teams");
  await expect(member.getByRole("heading", { name: "404" })).toBeVisible();
  await expect(member).toHaveURL(/\/admin\/teams$/);
  const admin = await signIn(browser, "admin");
  await admin.goto("/admin/teams");
  await expect(admin).toHaveURL(/\/admin\/communities$/);
});
