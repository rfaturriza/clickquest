import { getStore } from "../../../../server/store.ts";
import { notFound } from "../../../../server/rules.ts";
import { PID_COOKIE, assertSameOrigin, bearer, errorResponse, json, readCookie } from "../../../../server/http.ts";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Public view. Never contains the target unless this browser has already responded. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const view = await getStore().getPublic(id, readCookie(req, PID_COOKIE));
    if (!view) throw notFound();
    return json(view);
  } catch (e) {
    return errorResponse(e);
  }
}

/** Only the creator, holding the private key from publishing, may delete. */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    assertSameOrigin(req);
    const { id } = await params;
    await getStore().remove(id, bearer(req));
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
