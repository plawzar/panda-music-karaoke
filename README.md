# 🐼 PANDA MUSIC — Караоке-студия

Бесплатная локальная студия для синхронизации текста с вокалом, экспорта TTML/LRC и подготовки текстов для Apple Music и Genius.

**[📥 Скачать для Windows и Mac · beta.8 · ZIP 14 МБ](https://github.com/plawzar/panda-music-karaoke/releases/download/v0.1.0-beta.8/PANDA-MUSIC-Karaoke-Studio-Windows-macOS-v0.1.0-beta.8.zip)** · [Что нового](https://github.com/plawzar/panda-music-karaoke/releases/tag/v0.1.0-beta.8)

## 🚀 Как запустить

📂 Распакуйте ZIP. Внутри два файла запуска, выберите свой.

- 🪟 **Windows** — `Launch PANDA MUSIC Karaoke - Windows.bat`
- 🍎 **Mac** — `Launch PANDA MUSIC Karaoke - Mac.command`

🌐 При первом запуске нужен интернет. Лаунчер сам скачает зависимости и текстовую модель. Модели синхронизации скачиваются по мере использования. Аудио и тексты обрабатываются на компьютере.

## 💾 Модели и место на диске

| Для чего | Модель | Вес |
| --- | --- | ---: |
| Быстрая синхронизация | Whisper large-v3-turbo | 1,6 ГБ |
| Сложные треки | Whisper large-v3 | 3,1 ГБ |
| Синхронизация в облегчённом режиме | Whisper small | 0,5 ГБ |
| Apple Music и Genius | Qwen3 1.7B или 4B | 1,8 или 2,5 ГБ |

Размер установки зависит от моделей и драйверов. Ориентир по свободному месту — от **8 ГБ** для базовой установки и от **20 ГБ** для Windows с NVIDIA. Поддержка AMD Radeon экспериментальная.

🔄 **Начиная с beta.6** обновления устанавливает лаунчер. Откройте его и нажмите `Y`, когда появится предложение. [Инструкция по запуску и обновлению](START-HERE.txt)

![Редактор таймингов PANDA MUSIC](docs/studio-screenshot.png)

[🎧 Эталон синхронизации](resources/lyrics-sync/sindeiru-krov) · [💬 Сообщить об ошибке](https://github.com/plawzar/panda-music-karaoke/issues/new) · [Авторство](NOTICE.md) · [GPLv3](LICENSE)
