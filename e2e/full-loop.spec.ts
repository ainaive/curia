import fs from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  buildHistoryWorkbook,
  buildProductLineWorkbook,
  buildSampleWorkbook,
} from "../test/sample-import";
import {
  appearsWithin,
  closeIssue,
  fakeState,
  resetFakeAtomgit,
  signIn,
  waitForHydratedForm,
} from "./helpers";

test.describe.configure({ mode: "serial" });

// Withdrawn requirements stay searchable, so a fixed title would match the
// previous run's row when the suite is repeated (playwright --repeat-each).
// Unlike the import specs, this title is matched exactly and never goes
// through duplicate detection, so the stem can stay readable. This removes
// the title clash only; the suite still cannot be repeated end to end,
// because a release is released by a later test and cannot be scheduled
// into again.
const TITLE = `MR 支持多人会签审批 ${randomUUID().slice(0, 8)}`;
let url = "";

test.beforeAll(async () => {
  await resetFakeAtomgit();
});

test("a non-member of the AtomGit org cannot sign in", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "使用 AtomGit 账号登录" }).click();
  await page.locator('a[data-login="outsider"]').click();
  await expect(page.getByText(/你的账号不在组织内/)).toBeVisible();
});

test("submitter files a requirement", async ({ browser }) => {
  const page = await signIn(browser, "wanglei");
  await page.goto("/requirements/new");
  await page.getByLabel("需求标题").fill(TITLE);
  await page.getByLabel("期望交付日期").fill("2026-12-05");
  await page.getByText("合规与安全").click();
  await page.getByText("合并请求（MR）").click();
  await page
    .getByLabel("需求描述")
    .fill("【背景】资金相关变更需两人以上审批。\n\n【期望】支持会签规则。");
  // A validation error must keep what was already typed, not wipe the form.
  await page.getByRole("button", { name: "提交需求" }).click();
  await expect(page.getByText("请检查标红的字段")).toBeVisible();
  await expect(page.getByLabel("需求标题")).toHaveValue(TITLE);
  await expect(page.getByLabel("需求描述")).toHaveValue(
    "【背景】资金相关变更需两人以上审批。\n\n【期望】支持会签规则。",
  );
  await page.getByRole("radiogroup", { name: "业务价值" }).getByText("关键").click();
  await page.getByText("多个团队").click();
  await page.getByRole("radiogroup", { name: "紧急程度" }).getByText("高").click();
  await page.getByLabel("紧急原因").fill("季度合规审计");
  await expect(page.getByText("4.4")).toBeVisible(); // live suggested score
  await page.getByRole("button", { name: "提交需求" }).click();
  await expect(page).toHaveURL(/\/requirements\/CUR-\d{4}$/);
  url = page.url();
  await expect(page.getByText("待接口人确认").first()).toBeVisible();
});

test("liaison confirms, RAT accepts with a reason", async ({ browser }) => {
  const liaison = await signIn(browser, "chenjing");
  await liaison.goto("/requirements?tab=confirm");
  await expect(liaison.getByRole("link", { name: TITLE })).toBeVisible();
  await liaison.goto(url);
  await liaison.getByRole("button", { name: "确认，进入待评审" }).click();
  await expect(liaison.getByText("待评审").first()).toBeVisible();

  const rat = await signIn(browser, "linxiaowen");
  await rat.goto("/review");
  await expect(rat.getByRole("link", { name: TITLE })).toBeVisible();
  await rat.getByRole("button", { name: "记录决议" }).click();
  const dialog = rat.getByRole("dialog");
  await dialog.getByRole("button", { name: "确定" }).click();
  await expect(dialog.getByRole("alert")).toContainText("请填写决议理由");
  // Trigger a second validation error after typing: the dialog must keep the
  // values instead of resetting the form.
  await dialog.getByLabel(/决议理由/).fill("支付与安全合规均有会签诉求，同意接受。");
  await dialog.getByLabel("会议").fill("第 24 次例会");
  await dialog.getByText("重复", { exact: true }).click();
  await dialog.getByRole("button", { name: "确定" }).click();
  await expect(dialog.getByRole("alert")).toContainText("请选择与之重复的需求");
  await expect(dialog.getByLabel(/决议理由/)).toHaveValue("支付与安全合规均有会签诉求，同意接受。");
  await expect(dialog.getByLabel("会议")).toHaveValue("第 24 次例会");
  await dialog.getByLabel("会议").fill("");
  await dialog.getByText("接受", { exact: true }).click();
  await dialog.getByRole("button", { name: "确定" }).click();
  await expect(rat.getByText("待评审池为空。")).toBeVisible();
  // The pool empties as soon as the decision is recorded, but the requirement
  // page may still render its previous state. Wait for it here, so the next
  // test does not open a stale page and miss the 排期 action.
  await rat.goto(url);
  await expect(rat.getByText("已接受").first()).toBeVisible();
});

test("RAT schedules across two dev teams and AtomGit issues are created", async ({ browser }) => {
  // The fake AtomGit is reset once per worker, not per repeat, so a repeated
  // run starts with the previous run's issues. Count what this run adds.
  const childIssues = async () =>
    (await fakeState()).issues.filter((i) => i.repo !== "atomgit-dev/platform").length;
  const before = await childIssues();
  const rat = await signIn(browser, "linxiaowen");
  await rat.goto(url);
  await rat.getByRole("button", { name: "排期", exact: true }).click();
  const d = rat.getByRole("dialog");
  await d.getByLabel("发布版本").selectOption({ label: "v3.8 · 2027-01-22" });
  await d.getByRole("checkbox", { name: "代码仓组" }).check();
  await d.getByLabel("代码仓组 工作量（人周）").fill("1.5");
  await d.getByRole("checkbox", { name: "安全组" }).check();
  await d.getByLabel("安全组 工作量（人周）").fill("1");
  await d.getByRole("button", { name: "确定" }).click();
  await expect(rat.getByText("排期晚于期望")).toBeVisible();

  await expect.poll(childIssues).toBe(before + 2);
  await rat.reload();
  await expect(rat.getByText("开发中")).toHaveCount(2);
  await expect(rat.getByText("atomgit-dev/platform #1")).toBeVisible();
});

test("closing issues via webhooks and releasing the version delivers it", async ({ browser }) => {
  const admin = await signIn(browser, "admin");
  await admin.goto("/admin/settings");
  await admin.getByRole("button", { name: "为开发团队仓库注册 Webhook" }).click();
  await expect(admin.getByText(/新注册 \d+ 个 Webhook/)).toBeVisible();
  expect((await fakeState()).hooks.length).toBeGreaterThan(0);

  for (const issue of (await fakeState()).issues.filter((i) => i.repo !== "atomgit-dev/platform")) {
    await closeIssue(issue.repo, issue.number);
  }

  await admin.goto(url);
  await expect
    .poll(async () => {
      await admin.reload();
      return admin.getByText("已完成").count();
    })
    .toBe(2);
  await expect(admin.getByText("已排期").first()).toBeVisible(); // release not out yet

  await admin.goto("/releases");
  const v38 = admin.locator("section", { has: admin.getByRole("heading", { name: "v3.8" }) });
  await v38.getByLabel("状态").selectOption("released");
  await v38.getByRole("button", { name: "保存" }).click();
  await expect(admin.getByText("已更新版本")).toBeVisible();

  await admin.goto(url);
  await expect
    .poll(async () => {
      await admin.reload();
      return admin.getByText("已交付").count();
    })
    .toBeGreaterThan(0);
  await expect(admin.getByText("交付", { exact: true })).toBeVisible(); // timeline entry
});

test("a liaison imports a spreadsheet, resolving errors and duplicates", async ({
  browser,
}, info) => {
  const file = path.join(info.outputDir, "2027Q1_支付中台需求汇总.xlsx");
  await fs.mkdir(info.outputDir, { recursive: true });
  await fs.writeFile(file, Buffer.from(await buildSampleWorkbook()));

  const page = await signIn(browser, "chenjing");
  await page.goto("/import");
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "上传并识别字段" }).click();
  await expect(page).toHaveURL(/\/import\/[0-9a-f-]+$/);
  await expect(page.getByText("已识别 8 / 9 列")).toBeVisible();

  await page.locator('select[name^="val:team:"]').selectOption({ label: "支付中台" });
  await page.locator('select[name^="val:impact:"]').selectOption({ label: "多个团队" });
  await page.getByRole("button", { name: "下一步：预览与校验" }).click();
  // 下季度 and the empty title are errors; the 会签 row duplicates the requirement
  // filed above and the README row repeats an earlier row.
  await expect(page.getByRole("button", { name: "确认导入 6 条" })).toBeDisabled();

  await page.getByLabel("修正期望交付日期").fill("2027-04-01");
  await page.getByRole("button", { name: "保存" }).first().click();
  await expect(page.getByRole("button", { name: "确认导入 7 条" })).toBeDisabled();
  await page.getByRole("button", { name: "跳过此行" }).click();
  // Resolved rows leave the default 需处理 view.
  await expect(page.getByRole("button", { name: "跳过此行" })).toHaveCount(0);
  await page.getByRole("button", { name: "合并两行" }).click();
  await expect(page.getByRole("button", { name: "合并两行" })).toHaveCount(0);
  await page.getByRole("button", { name: "改为 +1 并附说明" }).click();

  const commit = page.getByRole("button", { name: "确认导入 7 条" });
  await expect(commit).toBeEnabled();
  await commit.click();
  await expect(page.getByRole("heading", { name: "导入完成" })).toBeVisible();
  await expect(page.getByText("已导入 7 条需求")).toBeVisible();

  await page.getByRole("link", { name: "去确认导入的需求" }).click();
  await expect(page.getByRole("link", { name: "交易流水导出支持 CSV 分片" })).toBeVisible();
});

test("an admin imports historical rows and keeps saved status mappings", async ({
  browser,
}, info) => {
  const file = path.join(info.outputDir, "历史需求表.xlsx");
  await fs.mkdir(info.outputDir, { recursive: true });
  await fs.writeFile(
    file,
    Buffer.from(
      await buildHistoryWorkbook([
        ["", "", "支付中台", "企业版历史交付能力", "已完成", "", ""],
        ["", "", "支付中台", "历史开发中能力", "开发中", "", ""],
      ]),
    ),
  );

  const page = await signIn(browser, "admin");
  await page.goto("/import");
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "上传并识别字段" }).click();
  await expect(page).toHaveURL(/\/import\/[0-9a-f-]+$/);

  const statusSelect = (raw: string) =>
    page.locator("label", { hasText: raw }).locator('select[name^="val:status:"]');
  await statusSelect("已完成").selectOption({ label: "已交付" });
  await page.getByRole("button", { name: "下一步：预览与校验" }).click();
  await expect(statusSelect("已完成")).toHaveValue("delivered");

  await statusSelect("开发中").selectOption({ label: "已排期" });
  await page.getByRole("button", { name: "重新应用映射" }).click();
  await expect(page.getByRole("button", { name: "确认导入 2 条" })).toBeEnabled();
  await page.getByRole("button", { name: "确认导入 2 条" }).click();

  await expect(page.getByText("已导入 2 条需求")).toBeVisible();
  await expect(page.getByRole("link", { name: "去确认导入的需求" })).toHaveCount(0);
});

test("an admin creates a product line and reuses a team alias on import", async ({
  browser,
}, info) => {
  const suffix = randomUUID().slice(0, 12);
  const communityName = `测试社区-${suffix}`;
  const alias = `导入别名-${suffix}`;
  const productLine = `计算产品线-${suffix}`;
  // Withdrawn requirements stay searchable and feed duplicate detection, so
  // a rerun's title must not score as similar to the old row. Detection starts
  // at 0.3 and a long shared stem alone exceeds it, so the stem stays short.
  const title = `别名 ${randomUUID()}`;
  const file = path.join(info.outputDir, "产品线与团队别名.xlsx");
  let requirementUrl = "";
  await fs.mkdir(info.outputDir, { recursive: true });
  await fs.writeFile(
    file,
    Buffer.from(await buildProductLineWorkbook({ title, team: alias, productLine: "底座" })),
  );

  try {
    const page = await signIn(browser, "admin");
    await page.goto("/admin/communities");
    await waitForHydratedForm(page.locator("form").filter({ has: page.locator("#new-team") }));
    await page.locator("#new-team").fill(communityName);
    await page.locator("#new-team-line").selectOption({ label: "底座" });
    await page.getByRole("button", { name: "新建社区" }).click();
    await expect(page.getByText("已创建社区", { exact: true })).toBeVisible();
    const teamCard = page
      .locator("section")
      .filter({ has: page.locator(`input[name="name"][value="${communityName}"]`) });
    await expect(teamCard).toBeVisible();
    const aliasForm = teamCard.locator("form").filter({ has: page.locator('input[name="alias"]') });
    await waitForHydratedForm(aliasForm);
    await teamCard.locator('input[name="alias"]').fill(alias);
    await teamCard.getByRole("button", { name: "添加别名" }).click();
    await expect(page.getByText("已添加社区别名", { exact: true })).toBeVisible();
    await expect(teamCard.getByText(alias, { exact: true })).toBeVisible();

    await page.goto("/admin/product-lines");
    await waitForHydratedForm(
      page.locator("form").filter({ has: page.locator("#new-product-line") }),
    );
    await page.locator("#new-product-line").fill(productLine);
    await page.getByRole("button", { name: "新建产品线" }).click();
    await expect(page.locator(`input[name="name"][value="${productLine}"]`)).toBeVisible();

    // A requirement's product line is its community's, so move the new
    // community onto the line just created before importing into it.
    await page.goto("/admin/communities");
    const communityCard = page.locator("section").filter({
      has: page.locator(`input[name="name"][value="${communityName}"]`),
    });
    await waitForHydratedForm(
      communityCard.locator("form").filter({ has: page.locator('select[name="productLineId"]') }),
    );
    await communityCard
      .locator('select[name="productLineId"]')
      .selectOption({ label: productLine });
    await communityCard.getByRole("button", { name: "保存" }).click();
    await expect(page.getByText("已调整所属产品线", { exact: true })).toBeVisible();
    await page.reload();
    await expect(
      communityCard.locator(
        `select[name="productLineId"] option:checked:text-is("${productLine}")`,
      ),
    ).toHaveCount(1);

    await page.goto("/import");
    await waitForHydratedForm(
      page.locator("form").filter({ has: page.locator('input[type="file"]') }),
    );
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.getByRole("button", { name: "上传并识别字段" }).click();
    await expect(page).toHaveURL(/\/import\/[0-9a-f-]+$/);
    await waitForHydratedForm(
      page
        .locator("form")
        .filter({ has: page.getByRole("button", { name: "下一步：预览与校验" }) }),
    );
    await page.getByRole("button", { name: "下一步：预览与校验" }).click();
    await page.getByRole("button", { name: "确认导入 1 条" }).click();
    await expect(page.getByText("已导入 1 条需求")).toBeVisible();

    await page.goto(`/requirements?q=${encodeURIComponent(title)}`);
    await page.getByRole("link", { name: title }).click();
    await expect(page.getByText(communityName).first()).toBeVisible();
    await expect(page.getByText(productLine).first()).toBeVisible();
    requirementUrl = page.url();
  } finally {
    // The imported requirement is visible to later specs: withdraw it. The
    // team, alias and product line have no delete action by design and stay.
    const page = await signIn(browser, "admin");
    if (requirementUrl) {
      await page.goto(requirementUrl);
      const withdraw = page.getByRole("button", { name: "撤回" });
      // A server reset between runs can already have removed it; otherwise
      // the page streams in, so give the button time to appear before
      // deciding it is absent.
      if (await appearsWithin(withdraw)) {
        await waitForHydratedForm(withdraw);
        await withdraw.click();
        await page.getByRole("dialog").getByRole("button", { name: "确定" }).click();
        await expect(page.getByText("已撤回").first()).toBeVisible();
      }
    }
  }
});

test("an admin remembers a mapped team value as an alias", async ({ browser }, info) => {
  const alias = "支付团队E2E";
  const title = `记忆 ${randomUUID()}`;
  const file = path.join(info.outputDir, "记住团队别名.xlsx");
  let requirementUrl = "";
  await fs.mkdir(info.outputDir, { recursive: true });
  await fs.writeFile(
    file,
    Buffer.from(await buildHistoryWorkbook([["", "", alias, title, "", "", ""]])),
  );

  try {
    const page = await signIn(browser, "admin");
    await page.goto("/import");
    await waitForHydratedForm(
      page.locator("form").filter({ has: page.locator('input[type="file"]') }),
    );
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.getByRole("button", { name: "上传并识别字段" }).click();
    await expect(page).toHaveURL(/\/import\/[0-9a-f-]+$/);
    await waitForHydratedForm(
      page
        .locator("form")
        .filter({ has: page.getByRole("button", { name: "下一步：预览与校验" }) }),
    );
    await page.locator('select[name^="val:team:"]').selectOption({ label: "支付中台" });
    await page.locator('input[name^="alias:"]').check();
    await page.getByRole("button", { name: "下一步：预览与校验" }).click();
    await page.getByRole("button", { name: "确认导入 1 条" }).click();
    await expect(page.getByText("已导入 1 条需求")).toBeVisible();
    await page.goto(`/requirements?q=${encodeURIComponent(title)}`);
    await page.getByRole("link", { name: title }).click();
    await expect(page.getByText(title).first()).toBeVisible();
    requirementUrl = page.url();

    await page.goto("/admin/communities");
    const teamCard = page
      .locator("section")
      .filter({ has: page.locator('input[name="name"][value="支付中台"]') });
    await expect(teamCard.getByText(alias, { exact: true })).toBeVisible();
  } finally {
    // Withdraw the imported requirement and drop the alias, so later specs
    // see 支付中台 with its seeded spellings only.
    const page = await signIn(browser, "admin");
    if (requirementUrl) {
      await page.goto(requirementUrl);
      const withdraw = page.getByRole("button", { name: "撤回" });
      // A server reset between runs can already have removed it.
      if (await appearsWithin(withdraw)) {
        await waitForHydratedForm(withdraw);
        await withdraw.click();
        await page.getByRole("dialog").getByRole("button", { name: "确定" }).click();
        await expect(page.getByText("已撤回").first()).toBeVisible();
      }
    }

    await page.goto("/admin/communities");
    const removeAlias = page.getByRole("button", { name: `删除社区别名 ${alias}` });
    const teamCard = page
      .locator("section")
      .filter({ has: page.locator('input[name="name"][value="支付中台"]') });
    if (await appearsWithin(removeAlias)) {
      await waitForHydratedForm(page.locator("form").filter({ has: removeAlias }));
      await teamCard.getByRole("button", { name: `删除社区别名 ${alias}` }).click();
      await expect(teamCard.getByText(alias, { exact: true })).toHaveCount(0);
    }
  }
});
