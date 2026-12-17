// Положи файл сюда: app/api/notify/route.ts
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const clip = (v: unknown, n = 120) => String(v ?? "").slice(0, n);

export async function POST(req: Request) {
  const hook = process.env.DISCORD_WEBHOOK_URL;
  if (!hook) return NextResponse.json({ skipped: true });

  const token = (req.headers.get("authorization") || "").replace("Bearer ", "");
  const sb = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
  const { data } = await sb.auth.getUser(token);
  if (!data.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const b = await req.json();
  const content =
    `**Заказ #${String(clip(b.number, 10)).padStart(4, "0")}** · ${clip(b.client)}\n` +
    `Статус: ${clip(b.from)} → **${clip(b.to)}**\n` +
    `Исполнитель: ${clip(b.assignee) || "не указан"} · Цена: ${clip(b.price)}\n` +
    `Изменил: ${clip(b.by)}`;

  await fetch(hook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
  });
  return NextResponse.json({ ok: true });
}