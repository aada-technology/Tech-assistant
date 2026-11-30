import { auth } from "@/auth";
import { config } from "@/lib/config";
import { loadSkills } from "@/lib/skills";

export async function GET() {
  const session = await auth();
  if (!session?.user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const { skills } = loadSkills(config.skillsDir);
  return Response.json(
    { skills: skills.map(({ name, description }) => ({ name, description })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
