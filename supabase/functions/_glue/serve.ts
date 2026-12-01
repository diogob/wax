import { type ErrorCode, WaxError } from "../_domain/errors.ts";
import { userClient } from "./db.ts";

const status: Record<ErrorCode, number> = {
  unauthorized: 401,
  bad_request: 400,
  conflict: 409,
  not_implemented: 501,
  unavailable: 503,
  internal: 500,
};

function errorResponse(err: unknown): Response {
  const error = err instanceof WaxError ? err : new WaxError("internal");
  if (!(err instanceof WaxError)) console.error(err);
  return json({ error: error.code, message: error.message }, status[error.code]);
}

function json(body: unknown, init: number | ResponseInit = 200): Response {
  const opts = typeof init === "number" ? { status: init } : init;
  return new Response(JSON.stringify(body), {
    ...opts,
    headers: { "content-type": "application/json", ...corsHeaders, ...opts.headers },
  });
}

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

/**
 * Resolves the caller's user id from their JWT.
 * Never trust a user id sent in the request body.
 */
async function requireUser(
  req: Request,
): Promise<{ userId: string; authorization: string }> {
  const authorization = req.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) throw new WaxError("unauthorized");

  const { data, error } = await userClient(authorization).auth.getUser(authorization.slice(7));
  if (error || !data.user) throw new WaxError("unauthorized");

  return { userId: data.user.id, authorization };
}

type Handler = (req: Request, ctx: { userId: string; authorization: string }) => Promise<Response>;

/** Wraps a handler with CORS, POST-only, auth and error mapping. */
function serveAuthenticated(handler: Handler) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    if (req.method !== "POST") return new Response(null, { status: 405, headers: corsHeaders });
    try {
      return await handler(req, await requireUser(req));
    } catch (err) {
      return errorResponse(err);
    }
  });
}

/** Reads a JSON body and returns the named fields, each required to be a string. */
async function readStrings<Name extends string>(
  req: Request,
  names: Name[],
): Promise<Record<Name, string>> {
  const body: unknown = await req.json().catch(() => null);
  const values = names.map((name) => [name, (body as Record<string, unknown> | null)?.[name]]);
  const missing = values.filter(([, value]) => typeof value !== "string").map(([name]) => name);
  if (missing.length > 0) {
    throw new WaxError("bad_request", `expected a JSON body with ${missing.join(", ")}`);
  }
  return Object.fromEntries(values) as Record<Name, string>;
}

/** The public site URL; statements carry it as Origin. */
function siteUrl(): string {
  const url = Deno.env.get("WAX_SITE_URL");
  if (!url) throw new Error("WAX_SITE_URL is not set");
  return url;
}

export { json, readStrings, serveAuthenticated, siteUrl };
