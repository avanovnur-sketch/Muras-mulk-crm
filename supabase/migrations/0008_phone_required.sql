-- Миграция 0008: бот настаивает на номере телефона; уведомление «нет свободного менеджера»
insert into bot_texts (key, lang, body) values
 ('q_phone_again','ru','Чтобы наш специалист подобрал для Вас условия ипотеки, пожалуйста, напишите Ваш номер WhatsApp (например: +996 700 123 456).'),
 ('q_phone_again','ky','Адисибиз сизге ипотека шарттарын тандап бериши үчүн, WhatsApp номериңизди жазыңызчы (мисалы: +996 700 123 456).')
on conflict (key, lang) do update set body = excluded.body;
-- assign_next_manager: при отсутствии свободного менеджера — уведомление руководству (см. миграцию в Supabase «notify_no_free_manager»)
