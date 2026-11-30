export type Membership = "member" | "not_member" | "unknown";

/**
 * Ask GitHub whether the signed-in user is an active member of `org`, using the user's
 * own OAuth token (needs the read:org scope).
 *
 * "unknown" means GitHub could not give an answer (network error, outage, rate limit),
 * so the caller can decide how long to tolerate that.
 */
export async function checkOrgMembership(
  accessToken: string | undefined,
  org: string,
): Promise<Membership> {
  if (!accessToken) return "not_member";
  try {
    const res = await fetch(
      `https://api.github.com/user/memberships/orgs/${encodeURIComponent(org)}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "internal-ai-assistant",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (res.ok) {
      const data = (await res.json()) as { state?: string };
      return data.state === "active" ? "member" : "not_member";
    }
    // A rate-limited 403 says nothing about membership.
    if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") return "unknown";
    // 401: token revoked. 403/404: not a member, or the org hasn't approved this OAuth app.
    if (res.status === 401 || res.status === 403 || res.status === 404) return "not_member";
    return "unknown";
  } catch {
    return "unknown";
  }
}
