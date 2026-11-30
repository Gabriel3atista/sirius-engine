import type { Metadata } from "next";
import localFont from "next/font/local";
import "./styles.css";

const interDisplay = localFont({
  src: [
    { path: "../public/fonts/InterDisplay-Regular.woff2", weight: "400" },
    { path: "../public/fonts/InterDisplay-Medium.woff2", weight: "500" },
    { path: "../public/fonts/InterDisplay-SemiBold.woff2", weight: "600" },
    { path: "../public/fonts/InterDisplay-Bold.woff2", weight: "700" },
  ],
  variable: "--font-inter-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Baixa aí — vídeos sem complicação",
  description: "Baixe vídeos da internet em poucos passos.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body className={`${interDisplay.variable} min-h-svh scheme-dark bg-neutral-950 font-sans text-neutral-100 antialiased`}>{children}</body>
    </html>
  );
}
