export const token: string = Buffer.alloc(32, 7).toString("base64url");
export const apiOrigin: string = "http://localhost:14400";
export const pendingUser: import("./contracts").AuthUser = {
  id: "e958940d-217a-470c-bb0b-7b75b0c1c742",
  email: "caller@example.com",
  status: "pending_verification" as const,
  emailVerified: false,
};

export function jsonResponse(
  status: number,
  code: number,
  data: unknown = null,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Response {
  return new Response(
    JSON.stringify({
      code,
      message: "private untrusted server text",
      data,
      ...extra,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...headers,
      },
    },
  );
}
