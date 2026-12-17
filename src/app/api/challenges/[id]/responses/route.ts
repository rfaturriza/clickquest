import { getStore } from "../../../../../server/store.ts";
import {
  CHALLENGE_LIMITS,
  ChallengeError,
  isParticipantId,
  newParticipantId,
  parseClick,
} from "../../../../../server/rules.ts";
import {
  PID_COOKIE,
  assertSameOrigin,
  clientAddress,
  errorResponse,
  isHttps,
  json,
  participantCookie,
  readCapped,
  readCookie,
} from "../../../../../server/http.ts";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/**
 * Records one first click per browser. The target is returned only in this response.
 * A repeat returns 409 with the original result, so only the first click ever counts.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    assertSameOrigin(req);
    const { id } = await params;
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
      throw new ChallengeError("invalid", "Send the click as JSON.");
    const raw = await readCapped(req, CHALLENGE_LIMITS.maxResponseBodyBytes);
    let data: unknown;
    try {
      data = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      throw new ChallengeError("invalid", "Send one click.");
    }
    const click = parseClick(data);
    const existing = readCookie(req, PID_COOKIE);
    const participantId = isParticipantId(existing) ? existing : newParticipantId();
    const out = await getStore().respond(id, click, { participantId, address: clientAddress(req) });
    const cookie: Record<string, string> =
      participantId !== existing ? { "Set-Cookie": participantCookie(participantId, isHttps(req)) } : {};
    return out.status === "created"
      ? json({ status: "created", result: out.result }, 201, cookie)
      : json(
          {
            status: "repeat",
            code: "repeat",
            error: "You already answered this challenge. Only your first click counts.",
            result: out.result,
          },
          409,
          cookie
        );
  } catch (e) {
    return errorResponse(e);
  }
}
