import { connection } from "next/server";

// Показывает только, заданы ли переменные (true/false). Сами значения не раскрываются.
export async function GET() {
  await connection(); // читать переменные при каждом запросе, а не при сборке
  return Response.json({
    anthropicKey: Boolean(process.env.ANTHROPIC_API_KEY),
    openaiKey: Boolean(process.env.OPENAI_API_KEY),
    supabaseUrl: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabaseKey: Boolean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
    turnstileSiteKey: Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY),
  });
}
