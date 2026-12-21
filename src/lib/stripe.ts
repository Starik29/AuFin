import Stripe from "stripe";

let client: Stripe | undefined;

/** Клиент Stripe для серверного кода. Ключ STRIPE_SECRET_KEY задаётся в Vercel. */
export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  client ??= new Stripe(key);
  return client;
}
