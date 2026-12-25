import { Inter, JetBrains_Mono, Noto_Serif, Nunito } from "next/font/google";

// Шрифты для настроек. Файлы лежат на нашем сервере; без preload браузер скачивает
// только выбранный шрифт.
const inter = Inter({ variable: "--font-inter", preload: false });
const nunito = Nunito({ variable: "--font-nunito", preload: false });
const notoSerif = Noto_Serif({ variable: "--font-noto-serif", preload: false });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", preload: false });

export const fontVariables = [inter, nunito, notoSerif, jetbrains].map((f) => f.variable).join(" ");
