// Writes the sample import workbook (see test/sample-import.ts) for manual testing:
//   bun scripts/make-sample-import.ts [out.xlsx]
import { buildSampleWorkbook } from "../test/sample-import";

const out = process.argv[2] ?? "sample-import.xlsx";
await Bun.write(out, await buildSampleWorkbook());
console.log(`Wrote ${out}`);
