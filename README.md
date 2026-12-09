# 🐼 PANDA MUSIC — Караоке-студия

Бесплатная локальная студия для синхронизации текста с вокалом, подготовки текстов к релизу, проверки Explicit и форматирования для Genius.

**[🪟 Windows · EXE](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.13/PANDA-MUSIC-Karaoke-Studio-Windows-v0.1.0-beta.13.exe)** · **[🍎 macOS · приложение](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.13/PANDA-MUSIC-Karaoke-Studio-macOS-v0.1.0-beta.13.zip)** · **[📦 Общий ZIP](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.13/PANDA-MUSIC-Karaoke-Studio-Windows-macOS-v0.1.0-beta.13.zip)**

## ✨ Что нового в beta.13

- 🔄 Чтобы подготовить обновление, достаточно закрыть все вкладки студии. Она дождётся завершения обработки и при наличии новой версии сама остановится.
- 🚀 При следующем запуске через EXE или приложение macOS обновление установится автоматически.

[📋 Релиз beta.13](https://github.com/plawzar/panda-music-karaoke/releases/tag/v0.1.0-beta.13) · [📚 Все версии](https://github.com/plawzar/panda-music-karaoke/releases)

## 🔄 Как перейти на beta.13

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
