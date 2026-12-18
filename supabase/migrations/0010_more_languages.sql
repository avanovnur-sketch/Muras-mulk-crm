-- Дополнительные языки бота: казахский, узбекский, английский, турецкий
alter type lang_code add value if not exists 'kk';
alter type lang_code add value if not exists 'uz';
alter type lang_code add value if not exists 'en';
alter type lang_code add value if not exists 'tr';
