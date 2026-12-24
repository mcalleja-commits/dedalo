import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "@/styles/globals.css";

// Geist (sans) es la tipografía del sistema de diseño (docs/ui/design-system.md). Las variables las
// recoge `--font-sans` en globals.css; si la fuente no se puede descargar, se usa la del sistema.
const geistSans = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Dedalo · Crea tu serie vertical con un director de IA",
  description: "Cuéntale tu idea al Director y crea tu propia microserie vertical: guion, personajes, clips y montaje.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={`dark ${geistSans.variable} ${geistMono.variable}`}>
      <body className="dedalo-bg min-h-screen antialiased">{children}</body>
    </html>
  );
}
