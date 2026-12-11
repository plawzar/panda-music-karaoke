# 🐼 PANDA MUSIC — Караоке-студия

Бесплатная локальная студия для синхронизации текста с вокалом, подготовки текстов к релизу, проверки Explicit и форматирования для Genius.

**[🪟 Установить на Windows](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.14/PANDA-MUSIC-Karaoke-Studio-Windows-v0.1.0-beta.14.exe)** · **[🍎 Установить на macOS](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.14/PANDA-MUSIC-Karaoke-Studio-macOS-v0.1.0-beta.14.zip)** · **[📦 ZIP для ручного обновления](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.14/PANDA-MUSIC-Karaoke-Studio-Windows-macOS-v0.1.0-beta.14.zip)**

## ✨ Что нового в beta.14

- 🎚️ Шаг таймингов — **50 мс**, с Shift — **150 мс**. Исправлены прокрутка при прослушивании и проверка порядка строк.
- 📝 Apple Music → Explicit → версии для РФ и зарубежных площадок. Genius доступен отдельной вкладкой внутри «Текстов».
- 📄 DOCX хранит данные трека и редакции. В Chrome можно подтвердить замену предыдущего файла.
- 🔎 Explicit проверяет больше названий препаратов и сленга с учётом контекста.

[📋 Релиз beta.14](https://github.com/plawzar/panda-music-karaoke/releases/tag/v0.1.0-beta.14) · [📚 Все версии](https://github.com/plawzar/panda-music-karaoke/releases)

## 🔄 Как обновиться

- **С beta.13.** Закройте все вкладки студии. Она дождётся завершения обработки и при наличии новой версии остановится. Запустите EXE или приложение macOS, чтобы установить обновление.
- **С beta.12.** Один раз нажмите «Завершить работу студии» и снова откройте EXE или приложение macOS. Начиная с beta.13, достаточно закрывать вкладки.
- **С beta.10 или beta.11.** Остановите студию, запустите старый `.bat` на Windows или `.command` на macOS и нажмите `Y` при предложении обновиться. Затем пользуйтесь EXE или приложением macOS.

Проекты, загруженные файлы, экспорт и модели остаются в текущей установке. [Подробнее об установке и обновлении](docs/RELEASE_LAUNCHERS.md)

## 🚀 Первый запуск

Откройте скачанный `.exe` на Windows или распакуйте ZIP и откройте `.app` на macOS. При первом запуске нужен интернет для скачивания зависимостей и моделей. Аудио и тексты обрабатываются на компьютере.

![Редактор таймингов PANDA MUSIC](docs/studio-screenshot.png)

## 💾 Модели и место на диске

| Для чего | Модель | Вес |
| --- | --- | ---: |
| Быстрая синхронизация | Whisper large-v3-turbo | 1,6 ГБ |
| Сложные треки | Whisper large-v3 | 3,1 ГБ |
| Синхронизация в облегчённом режиме | Whisper small | 0,5 ГБ |
| Apple Music и Genius | Qwen3 1.7B или 4B | 1,8 или 2,5 ГБ |

Размер установки зависит от моделей и драйверов. Ориентир по свободному месту — от **8 ГБ** для базовой установки и от **20 ГБ** для Windows с NVIDIA. Поддержка AMD Radeon экспериментальная.

[Эталон синхронизации](resources/lyrics-sync/sindeiru-krov) · [Сообщить об ошибке](https://github.com/plawzar/panda-music-karaoke/issues/new) · [Авторство](NOTICE.md) · [GPLv3](LICENSE)
