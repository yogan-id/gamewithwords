# iPhone

## Сейчас: веб-приложение (PWA)

Отдельной сборки не нужно — iPhone использует сайт из папки `web`.

1. Откройте в Safari: https://yogan-id.github.io/gamewithwords/
2. «Поделиться» → «На экран „Домой“».
3. Приложение открывается на весь экран и работает без интернета.

## Потом: приложение для App Store (Capacitor)

Эта папка будет заменена проектом Xcode, который создаёт Capacitor из той же папки `web`:

```
npm i @capacitor/core @capacitor/cli @capacitor/ios
npx cap init GameWithWords com.yoganid.gamewithwords --web-dir web
npx cap add ios        # создаст ios/App (проект Xcode)
npx cap sync ios       # после каждого изменения в web
npx cap open ios       # открыть в Xcode (нужен Mac)
```

Тест без магазина: Xcode + кабель (бесплатный Apple ID, сборка живёт 7 дней) или TestFlight (Apple Developer, $99/год).
