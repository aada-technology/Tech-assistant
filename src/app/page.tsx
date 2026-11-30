import { redirect } from "next/navigation";
import { auth } from "@/auth";
import ChatLoader from "@/components/ChatLoader";

export default async function Home() {
  // The proxy already redirects signed-out visitors; this is the authoritative check.
  const session = await auth();
  if (!session?.user?.login) redirect("/signin");

  return (
    <ChatLoader
      user={{ name: session.user.name || session.user.login, login: session.user.login }}
      orgName={process.env.ORG_DISPLAY_NAME || "Aada"}
    />
  );
}
