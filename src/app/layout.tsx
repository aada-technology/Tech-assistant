import type { Metadata } from "next";
import "./globals.css";

const orgName = process.env.ORG_DISPLAY_NAME || "Aada";

export const metadata: Metadata = {
  title: `${orgName} Assistant`,
  description: `Internal AI assistant for the ${orgName} team`,
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="h-full">{children}</body>
    </html>
  );
}
