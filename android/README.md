# Android

## Сейчас: веб-приложение (PWA)

Отдельной сборки не нужно — Android использует сайт из папки `web`.

1. Откройте в Chrome: https://yogan-id.github.io/gamewithwords/
2. Меню ⋮ → «Установить приложение» (или «Добавить на главный экран»).
3. Приложение открывается на весь экран и работает без интернета.

## Потом: приложение для Google Play (Capacitor)

Эта папка будет заменена проектом Android Studio, который создаёт Capacitor из той же папки `web`:

```
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init GameWithWords com.yoganid.gamewithwords --web-dir web   # если ещё не сделано для iOS
npx cap add android    # создаст android/ (проект Android Studio)
npx cap sync android   # после каждого изменения в web
npx cap open android   # открыть в Android Studio (работает и на Windows)
```

Тест без магазина: собрать APK в Android Studio и установить на телефон, или внутреннее тестирование в Google Play Console ($25 один раз).
