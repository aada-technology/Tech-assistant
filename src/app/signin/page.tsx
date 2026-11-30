import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { signInWithGitHub } from "@/app/actions";
import { config } from "@/lib/config";

export default async function SignIn({ searchParams }: PageProps<"/signin">) {
  const session = await auth();
  if (session?.user?.login) redirect("/");

  const { error } = await searchParams;
  const org = config.allowedGithubOrg;
  const accessRule = org ? (
    <>
      members of the <strong>{org}</strong> GitHub organization
      {config.allowedGithubUsers.length > 0 && " and invited GitHub accounts"}
    </>
  ) : (
    <>invited GitHub accounts</>
  );

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-panel p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-accent text-lg font-semibold text-accent-fg">
            {config.orgName.charAt(0)}
          </div>
          <div>
            <h1 className="text-lg font-semibold">{config.orgName} Assistant</h1>
            <p className="text-sm text-muted">Internal team access only</p>
          </div>
        </div>

        {error && (
          <div className="mb-5 rounded-lg bg-warn-bg p-3 text-sm text-warn-fg" role="alert">
            {error === "AccessDenied" ? (
              <>
                This GitHub account doesn&apos;t have access. The assistant is open to {accessRule}. Ask
                an admin to add you{org && ", or an org owner to approve this app if it's new"}.
              </>
            ) : (
              <>Sign-in didn&apos;t work. Please try again.</>
            )}
          </div>
        )}

        <form action={signInWithGitHub}>
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-fg px-4 py-2.5 text-sm font-medium text-bg transition hover:opacity-90"
          >
            <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
            </svg>
            Sign in with GitHub
          </button>
        </form>

        <p className="mt-5 text-xs leading-relaxed text-muted">
          Access is limited to {accessRule} and is checked again every 15 minutes.
        </p>
      </div>
    </main>
  );
}
