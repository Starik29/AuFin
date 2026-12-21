import { createSupabaseServer } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/env";
import { CURRENCY, findProduct } from "@/lib/products";
import { getStripe } from "@/lib/stripe";

function fail(status: number, error: string) {
  return Response.json({ error }, { status });
}

// Создаёт страницу оплаты Stripe Checkout для выбранного товара и возвращает её адрес.
export async function POST(request: Request) {
  if (!supabaseConfigured) return fail(500, "Не настроено подключение к Supabase.");
  const stripe = getStripe();
  if (!stripe) return fail(500, "Не задан ключ STRIPE_SECRET_KEY в настройках Vercel.");

  const supabase = await createSupabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return fail(401, "Войдите в аккаунт.");
  const email = typeof claims.claims.email === "string" ? claims.claims.email : undefined;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "Не удалось прочитать запрос.");
  }
  const product = findProduct((body as { product?: unknown } | null)?.product);
  if (!product) return fail(400, "Неизвестный товар.");

  const origin = new URL(request.url).origin;
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: CURRENCY,
            unit_amount: product.priceCents,
            product_data: { name: `AuFin: ${product.title}`, description: product.description },
          },
        },
      ],
      // Способы оплаты (карты, Apple/Google Pay, MobilePay) включаются в Stripe Dashboard.
      client_reference_id: userId,
      metadata: { user_id: userId, product: product.id },
      payment_intent_data: { metadata: { user_id: userId, product: product.id } },
      customer_email: email,
      locale: "auto",
      success_url: `${origin}/buy?status=success`,
      cancel_url: `${origin}/buy?status=cancel`,
    });
    if (!session.url) return fail(502, "Stripe не вернул страницу оплаты.");
    return Response.json({ url: session.url });
  } catch (error) {
    console.error("Checkout session failed", error);
    return fail(502, "Не удалось открыть оплату. Попробуйте ещё раз.");
  }
}
