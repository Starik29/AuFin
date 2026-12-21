import { Suspense } from "react";
import type { Metadata } from "next";
import BuyClient from "./buy-client";

export const metadata: Metadata = { title: "Купить переводы — AuFin" };

async function BuyWithParams({ searchParams }: { searchParams: PageProps<"/buy">["searchParams"] }) {
  const { status } = await searchParams;
  return <BuyClient result={status === "success" ? "success" : status === "cancel" ? "cancel" : null} />;
}

export default function BuyPage({ searchParams }: PageProps<"/buy">) {
  return (
    <Suspense fallback={<BuyClient result={null} />}>
      <BuyWithParams searchParams={searchParams} />
    </Suspense>
  );
}
