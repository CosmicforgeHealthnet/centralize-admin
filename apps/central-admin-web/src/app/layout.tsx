import type { Metadata } from "next";
import { QueryProvider } from "@/providers/query-provider";
import "@fontsource/poppins/400.css";
import "@fontsource/poppins/600.css";
import "@fontsource/roboto/400.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cosmicforge Admin",
  description: "Cosmicforge HQ administration",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="">
      <body className="font-poppins antialiased">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
