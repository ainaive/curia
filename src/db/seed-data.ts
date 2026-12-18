/**
 * Reference data for product lines and communities, derived from the
 * requirements spreadsheet the team keeps. Seeded into dev/e2e databases and
 * into production once by an admin; everything here is editable afterwards
 * from the admin pages.
 *
 * Communities were normalised from the spreadsheet's 提出社区 column: 47
 * spellings collapse to 22 communities. A spelling becomes an alias only when
 * it is a variant of the same community (欧拉 → openEuler). When a cell named
 * two communities (Ascend/Hispark) the row belongs to the first one, and the
 * second stays an independent community rather than an alias, because it
 * raises requirements of its own.
 */

export const DIZUO_PRODUCT_LINE = "底座";

/** Communities created from the import wizard start here until an admin moves them. */
export const UNCATEGORISED_PRODUCT_LINE = "未分类";

export interface SeedCommunity {
  name: string;
  productLine: string;
  /** Other spellings the import should resolve to this community. */
  aliases: string[];
}

export const SEED_PRODUCT_LINES = [DIZUO_PRODUCT_LINE, UNCATEGORISED_PRODUCT_LINE] as const;

export const SEED_COMMUNITIES: SeedCommunity[] = [
  { name: "AtomGit", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "Ascend", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "CANN", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "HiSpark", productLine: DIZUO_PRODUCT_LINE, aliases: ["Hispark", "HiSpark 社区"] },
  { name: "MindSpore", productLine: DIZUO_PRODUCT_LINE, aliases: ["mindspore"] },
  { name: "ModelEngine", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "OSS-Compass", productLine: DIZUO_PRODUCT_LINE, aliases: ["OSS-Compass社区"] },
  {
    name: "OpenHarmony",
    productLine: DIZUO_PRODUCT_LINE,
    aliases: ["openharmony", "鸿蒙", "鸿蒙PC", "鸿蒙pc", "鸿蒙轻智能"],
  },
  { name: "OpenLoong", productLine: DIZUO_PRODUCT_LINE, aliases: ["openloong"] },
  { name: "openCsiTool", productLine: DIZUO_PRODUCT_LINE, aliases: ["openCsiTool社区"] },
  { name: "openEuler", productLine: DIZUO_PRODUCT_LINE, aliases: ["欧拉"] },
  { name: "openFuyao", productLine: DIZUO_PRODUCT_LINE, aliases: ["openfuyao"] },
  { name: "openGauss", productLine: DIZUO_PRODUCT_LINE, aliases: ["openGuass"] },
  {
    name: "openJiuwen",
    productLine: DIZUO_PRODUCT_LINE,
    aliases: ["openjiuwen", "openjiuwen社区"],
  },
  { name: "openUBMC", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "openlibing", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "openpangu", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "光轮智能社区", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "华为开发者发展与支持部", productLine: DIZUO_PRODUCT_LINE, aliases: ["华为开发者"] },
  { name: "开源镜像备份", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "计算", productLine: DIZUO_PRODUCT_LINE, aliases: [] },
  { name: "仓颉", productLine: DIZUO_PRODUCT_LINE, aliases: ["Cangjie"] },
];
