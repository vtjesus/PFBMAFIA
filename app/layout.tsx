import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Order Desk — история заказов",
  description: "Общая панель для учёта заказов команды"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body>{children}</body></html>;
}
