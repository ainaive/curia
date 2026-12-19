import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { ServiceError } from "@/server/actor";
import { createImportJob, MAX_IMPORT_BYTES, parseWorkbook } from "@/server/import";

/** Multipart upload of an .xlsx file (small enough for Vercel's 4.5 MB request limit). */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const form = await request.formData();
  const file = form.get("file");
  const communityId = String(form.get("communityId") ?? "");
  if (!(file instanceof File)) return NextResponse.json({ error: "请选择文件" }, { status: 400 });
  if (file.size > MAX_IMPORT_BYTES) {
    return NextResponse.json({ error: "文件不能超过 4 MB" }, { status: 400 });
  }
  try {
    const { sheet } = await parseWorkbook(await file.arrayBuffer());
    const id = await createImportJob(user, { communityId, fileName: file.name, sheet });
    return NextResponse.json({ id });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
