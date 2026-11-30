// Unauthenticated liveness check for Docker and load balancers. Reveals nothing.
export function GET() {
  return Response.json({ ok: true });
}
