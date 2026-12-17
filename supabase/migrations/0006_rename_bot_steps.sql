-- Миграция 0006: вопросы бота переименованы ask_* → q_*
update bot_texts set key = 'q_' || substr(key, 5) where key like 'ask\_%';
update bot_sessions set step = 'q_' || substr(step, 5) where step like 'ask\_%';
