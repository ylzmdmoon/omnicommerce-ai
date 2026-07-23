export function GET(): Response {
  return Response.json({
    status: "ok",
    checks: { process: "ok" }
  });
}
