# 🐼 PANDA MUSIC — Караоке-студия

Бесплатная локальная студия для синхронизации текста с вокалом, экспорта TTML и LRC, проверки текста и подготовки его для Apple Music и Genius.

**[📥 Скачать для Windows и macOS · beta.9 · ZIP ≈ 14 МБ](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.9/PANDA-MUSIC-Karaoke-Studio-Windows-macOS-v0.1.0-beta.9.zip)** · [Все релизы](https://github.com/plawzar/panda-music-karaoke/releases)

## ✨ Что нового в beta.9

Начиная с beta.9, если GitHub API возвращает `403` или `429`, лаунчер проверяет публичную страницу релизов. Он скачивает ZIP напрямую и сверяет SHA‑256 перед установкой. [Полное описание beta.9](https://github.com/plawzar/panda-music-karaoke/releases/tag/v0.1.0-beta.9)

## 🔄 Как обновиться

1. Закройте студию и снова откройте привычный лаунчер. Если он предложит обновление, нажмите `Y`.
2. Если лаунчер не предложил beta.9, скачайте ZIP и распакуйте его отдельно. Скопируйте **содержимое** распакованной папки в текущую установку, заменяя совпадающие файлы программы. Затем снова откройте лаунчер.

При обновлении сохраняются проекты, загруженные файлы, экспорт, модели и окружение. При ручном переносе оставьте на месте папки `projects`, `uploads`, `outputs`, `.model-cache`, `.runtime` и `venv`. [Подробная инструкция](START-HERE.txt)

## 🚀 Как запустить

Распакуйте ZIP и откройте файл для своей системы.

- **Windows** — `Launch PANDA MUSIC Karaoke - Windows.bat`
- **macOS** — `Launch PANDA MUSIC Karaoke - Mac.command`

При первом запуске нужен интернет для скачивания зависимостей и моделей. Аудио и тексты обрабатываются на компьютере.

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
