import NextAuth, { type DefaultSession } from "next-auth";
import GitHub from "next-auth/providers/github";
import { config } from "@/lib/config";
import { checkOrgMembership, type Membership } from "@/lib/github";

declare module "next-auth" {
  interface Session {
    user: { login: string } & DefaultSession["user"];
  }
}

// next-auth/jwt re-exports this interface from @auth/core, so augment it there.
declare module "@auth/core/jwt" {
  interface JWT {
    login?: string;
    githubToken?: string;
    accessCheckedAt?: number;
  }
}

if (!config.allowedGithubUsers.length && !config.allowedGithubOrg) {
  console.warn("No one can sign in: set ALLOWED_GITHUB_USERS and/or ALLOWED_GITHUB_ORG.");
}

/**
 * Is this GitHub user allowed in? Yes if their login is on ALLOWED_GITHUB_USERS, or if they are an
 * active member of ALLOWED_GITHUB_ORG. With neither set, nobody gets in.
 */
async function checkAccess(login: string | undefined, accessToken: string | undefined): Promise<Membership> {
  if (login && config.allowedGithubUsers.includes(login.toLowerCase())) return "member";
  if (!config.allowedGithubOrg) return "not_member";
  return checkOrgMembership(accessToken, config.allowedGithubOrg);
}

const loginOf = (profile: unknown) => String((profile as { login?: unknown } | undefined)?.login ?? "");

/** How often a signed-in user's access is checked again. */
const RECHECK_MS = 15 * 60 * 1000;
/** How long to keep someone signed in while GitHub can't be reached. */
const OUTAGE_GRACE_MS = 6 * 60 * 60 * 1000;

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    GitHub({
      // read:org is needed only to check org membership (it also sees private memberships).
      authorization: {
        params: { scope: config.allowedGithubOrg ? "read:user user:email read:org" : "read:user user:email" },
      },
    }),
  ],
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  pages: { signIn: "/signin", error: "/signin" },
  callbacks: {
    // Only allowed users and active members of the allowed GitHub org may sign in.
    async signIn({ account, profile }) {
      if (account?.provider !== "github") return false;
      return (await checkAccess(loginOf(profile), account.access_token)) === "member";
    },

    // Runs whenever a session is read. Re-checks access so people who leave the org (or are
    // removed from the allowlist) lose it within RECHECK_MS instead of when their session expires.
    async jwt({ token, account, profile }) {
      if (account && profile) {
        token.login = loginOf(profile);
        // Kept (inside the encrypted cookie) only when needed for the org re-check.
        token.githubToken = config.allowedGithubOrg ? account.access_token : undefined;
        token.accessCheckedAt = Date.now();
        return token;
      }
      const checkedAt = token.accessCheckedAt ?? 0;
      if (Date.now() - checkedAt < RECHECK_MS) return token;

      const membership = await checkAccess(token.login, token.githubToken);
      if (membership === "member") return { ...token, accessCheckedAt: Date.now() };
      if (membership === "not_member") return null; // ends the session
      return Date.now() - checkedAt < OUTAGE_GRACE_MS ? token : null;
    },

    // What the app sees. The GitHub token never leaves the encrypted session cookie.
    session({ session, token }) {
      session.user.login = token.login ?? "";
      return session;
    },
  },
});
