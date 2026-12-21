import { createClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, supabaseConfigured } from "@/lib/supabase/env";
import { findProduct } from "@/lib/products";
import { getStripe } from "@/lib/stripe";

// Stripe сообщает сюда об оплате. Подпись проверяется ключом STRIPE_WEBHOOK_SECRET,
// затем покупка зачисляется в базе функцией fulfill_purchase. Ответ не 2xx
// заставляет Stripe повторить уведомление; повтор ничего не зачислит дважды.
export async function POST(request: Request) {
  const stripe = getStripe();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const fulfillSecret = process.env.SUPABASE_FULFILL_SECRET;
  if (!stripe || !webhookSecret || !fulfillSecret || !supabaseConfigured) {
    console.error("Stripe webhook is not configured");
    return new Response("Not configured", { status: 500 });
  }

  const payload = await request.text();
  const signature = request.headers.get("stripe-signature") ?? "";
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(payload, signature, webhookSecret);
  } catch (error) {
    console.error("Stripe signature check failed", error);
    return new Response("Bad signature", { status: 400 });
  }

  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return new Response("Ignored", { status: 200 });
  }

  const session = event.data.object;
  // Отложенные способы оплаты: ждём async_payment_succeeded.
  if (session.payment_status !== "paid") {
    return new Response("Not paid yet", { status: 200 });
  }

  const userId = session.metadata?.user_id ?? session.client_reference_id;
  const product = findProduct(session.metadata?.product);
  if (!userId || !product) {
    console.error("Checkout session without user or product", session.id);
    return new Response("Missing metadata", { status: 200 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("fulfill_purchase", {
    p_secret: fulfillSecret,
    p_session_id: session.id,
    p_user_id: userId,
    p_product: product.id,
    p_amount_cents: session.amount_total,
    p_currency: session.currency,
  });
  if (error || !data?.ok) {
    console.error("fulfill_purchase failed", session.id, error ?? data);
    return new Response("Fulfillment failed", { status: 500 });
  }
  return new Response("OK", { status: 200 });
}
