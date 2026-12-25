import type { Metadata } from "next";
import AdminPanel from "./admin-panel";

export const metadata: Metadata = { title: "Управление — AuFin" };

export default function AdminPage() {
  return <AdminPanel />;
}
