import type { Metadata } from "next";
import "./styles.css";

export const metadata: Metadata = {
  title: "Baixa aí — vídeos sem complicação",
  description: "Baixe vídeos da internet em poucos passos.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
