# Order Desk — общая история заказов

Тёмная веб-панель на Next.js + Supabase для нескольких участников команды.

## Что уже реализовано

- Регистрация и вход по email/паролю.
- Общая рабочая область с доступом по членству.
- Добавление, просмотр, редактирование и удаление заказов.
- Поля: дата/время, Discord-ник, ID аккаунта, описание.
- Статусы: Новый, В работе, Выполнено, Ожидаю выплату, Выплачено, Отменено.
- Выбор исполнителя из участников общей команды.
- Несколько скриншотов к заказу (PNG/JPG/WEBP, до 10 MB каждый).
- Поиск по Discord, ID, описанию и номеру заказа.
- Фильтр по дате.
- Тёмный адаптивный интерфейс.
- Row Level Security (RLS) и приватное хранилище скриншотов.

## Запуск

Требуется Node.js 20+.

1. Создай проект на https://supabase.com.
2. В Supabase открой SQL Editor и выполни весь файл `supabase/schema.sql`.
3. В Authentication → Providers включи Email. Для теста можно отключить подтверждение email в Authentication → Settings.
4. Зарегистрируй первый аккаунт в приложении (после запуска) или создай его в Supabase Auth.
5. В SQL Editor выполни bootstrap-команды в конце `schema.sql`:
   - сначала создай workspace и скопируй его UUID;
   - затем добавь свой email как owner.
6. Скопируй `.env.example` в `.env.local` и заполни:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Supabase → Project Settings → API)
   - `NEXT_PUBLIC_WORKSPACE_ID` (UUID созданной рабочей области)
7. Установи зависимости и запусти:

```bash
npm install
npm run dev
```

Открой http://localhost:3000.

## Как подключить коллег

1. Коллега открывает сайт и регистрируется со своим email.
2. В Supabase SQL Editor владелец выполняет команду, заменив UUID и email:

```sql
insert into public.workspace_members (workspace_id, user_id, role)
select 'WORKSPACE_UUID', id, 'member'
from auth.users
where email = 'COLLEAGUE_EMAIL';
```

После этого коллега входит в приложение и видит общую историю заказов. Данные изолированы от пользователей, которые не добавлены в `workspace_members`.

Задайте отображаемые ники участников (эти имена появятся в списке исполнителей):

```sql
update public.workspace_members set display_name = 'ВАШ_DISCORD_НИК' where workspace_id = 'WORKSPACE_UUID' and user_id = (select id from auth.users where email = 'ВАШ_EMAIL');
update public.workspace_members set display_name = 'DISCORD_НИК_ДРУГА' where workspace_id = 'WORKSPACE_UUID' and user_id = (select id from auth.users where email = 'EMAIL_ДРУГА');
```

## Важно перед публикацией

- Не публикуй `service_role` key. В клиенте используется только anon/publishable key.
- Включи подтверждение email и настрой SMTP перед реальным использованием.
- Добавь лимиты на частоту регистрации/запросов и настрой резервные копии в Supabase.
- Если нужно несколько отдельных команд/рабочих пространств, понадобится добавить переключатель workspace.
- Сейчас любой участник рабочей области может редактировать и удалять заказы. Если нужно, можно ограничить это для ролей admin/owner.
