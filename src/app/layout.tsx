import type { Metadata } from "next";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: "Dedalo · Estudio de microdramas con IA",
  description: "Crea microseries verticales interactivas generadas con IA, desde un prompt.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="dark">
      <body className="dedalo-bg min-h-screen antialiased">{children}</body>
    </html>
  );
}
