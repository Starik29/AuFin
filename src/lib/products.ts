/**
 * Что продаётся. Цены меняются здесь (в центах, EUR).
 * Что даёт товар (сколько переводов, на сколько дней пропуск), задано в базе:
 * функция fulfill_purchase в supabase/migrations/20261221000000_purchases.sql.
 */
export type ProductId = "pack_20" | "pack_100" | "pass_day" | "pass_week";

export type Product = {
  id: ProductId;
  kind: "pack" | "pass";
  title: string;
  description: string;
  priceCents: number;
};

export const PRODUCTS: Product[] = [
  { id: "pack_20", kind: "pack", title: "20 переводов", description: "Без срока действия", priceCents: 149 },
  { id: "pack_100", kind: "pack", title: "100 переводов", description: "Без срока действия", priceCents: 499 },
  { id: "pass_day", kind: "pass", title: "Пропуск на день", description: "24 часа, до 100 переводов в день", priceCents: 199 },
  { id: "pass_week", kind: "pass", title: "Пропуск на неделю", description: "7 дней, до 100 переводов в день", priceCents: 699 },
];

export const CURRENCY = "eur";

export function findProduct(id: unknown): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

export function formatPrice(cents: number): string {
  return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "EUR" }).format(cents / 100);
}
