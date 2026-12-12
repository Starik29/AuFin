import { ACCESS_CODE_HEADER, isAccessCodeValid } from "@/lib/auth";

export async function POST(request: Request) {
  const ok = isAccessCodeValid(request.headers.get(ACCESS_CODE_HEADER));
  return Response.json({ ok }, { status: ok ? 200 : 401 });
}
