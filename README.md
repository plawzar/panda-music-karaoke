# 🐼 PANDA MUSIC — Караоке-студия

Бесплатная локальная студия для синхронизации текста с вокалом, подготовки текстов к релизу, проверки Explicit и публикации в Genius.

**[📥 Windows · EXE](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.12/PANDA-MUSIC-Karaoke-Studio-Windows-v0.1.0-beta.12.exe)** · **[🍎 macOS · приложение](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.12/PANDA-MUSIC-Karaoke-Studio-macOS-v0.1.0-beta.12.zip)** · [Все релизы](https://github.com/plawzar/panda-music-karaoke/releases)

## ✨ Что нового в beta.12

- 🚀 Тихий запуск на Windows и macOS с автоматическими обновлениями.
- 🎚️ Правка текста с сохранением совпавших таймингов, восстановление пропусков по аудио и отдельные загрузки TTML и LRC.
- 📝 Один раздел «Тексты» для Explicit, релиза и Genius. Проверка учитывает варианты написания и контекст соседних строк.

[Описание релиза beta.12](https://github.com/plawzar/panda-music-karaoke/releases/tag/v0.1.0-beta.12)

## 🔄 Как обновиться

**С beta.10 или beta.11.** Остановите студию, один раз запустите старый `.bat` или `.command` и нажмите `Y` при предложении обновиться. После этого запускайте студию через `.exe` или `.app` рядом с прежними файлами запуска. Проекты, экспорт и модели остаются в текущей папке.

**С beta.12.** При запуске через `.exe` или `.app` студия автоматически проверяет и устанавливает обновления программы.

[Общий ZIP для ручного обновления](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.12/PANDA-MUSIC-Karaoke-Studio-Windows-macOS-v0.1.0-beta.12.zip) · [Инструкция по запуску и обновлению](docs/RELEASE_LAUNCHERS.md)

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
