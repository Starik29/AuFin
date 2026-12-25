import type { Metadata, Viewport } from "next";
import "./globals.css";
import { UI_BOOT_SCRIPT } from "@/lib/ui-boot";
import { fontVariables } from "./fonts";
import { InlineScript } from "./inline-script";
import ServiceWorkerRegister from "./sw-register";

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: "AuFin", statusBarStyle: "default" },
  title: "AuFin — голосовой переводчик",
  description: "Запишите речь на языке оригинала и получите текст с переводом на русский",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ru" className={`h-full antialiased ${fontVariables}`} suppressHydrationWarning>
      <body className="min-h-full flex flex-col">
        <InlineScript html={UI_BOOT_SCRIPT} />
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
