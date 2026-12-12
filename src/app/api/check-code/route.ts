import { ACCESS_CODE_HEADER, isAccessCodeConfigured, isAccessCodeValid } from "@/lib/auth";

export async function POST(request: Request) {
  if (!isAccessCodeConfigured()) {
    return Response.json({ ok: false, reason: "not-configured" }, { status: 503 });
  }
  const ok = isAccessCodeValid(request.headers.get(ACCESS_CODE_HEADER));
  return Response.json({ ok }, { status: ok ? 200 : 401 });
}
