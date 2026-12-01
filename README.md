# DriveMedia

Служба мультимедиа для BMW iDrive 7 (MGU). Свой сетевой движок слушает только `127.0.0.1` и не меняет маршруты машины, штатную сеть и другие приложения. Рядом с RideTube ставится отдельными именами, портами и uid.

Это не сборка RideTube и не копия её кода. Исходники DriveMedia — GPL-3.0-or-later. Бинарь Xray лежит рядом, под MPL-2.0, и в дерево GPL не вмешан.

На автомобиле это ещё не проверено. Успех симулятора на Mac не является результатом BMW.

## Что уже можно запустить здесь

```sh
node --test --test-timeout=20000 test/*.test.js
node src/server/index.js
```

Симулятор: http://127.0.0.1:18770 . Баннер на экране говорит, что это не головное устройство. Состояние машины в симуляторе переключается кнопками. На настоящей MGU кнопок «стоянка / движение» нет. Пока нет адаптера, состояние неизвестно: без галочки в настройках видео и звук закрыты. Галочка «видео в движении» по умолчанию выключена.

## Как добавить в MGU Store

В Store: Settings → Add source, ввести

```
zitalek11/drivemedia
```

и выбрать **Releases**. Store читает релиз с меткой `catalog`. Ветку выбирать не нужно: в ней нет готового пакета.

В списке появится служба **DriveMedia** 0.1.0. Это не плитка на экране iDrive и не клиент YouTube. Установка поднимает фоновую службу рядом с RideTube. На экране машины ролики от этого не появятся: в пакете нет приложения iDrive, декодера видео и штатного звука.

Нужны уже установленные `mgu-deploy` 0.7.0 и `jap-node22` 22.23.4. У RideTube `jap-node22` уже есть в своём источнике. Если проверка на машине не пройдёт, Store откатывает установку.

## Документы

- [PROJECT_STATUS.md](PROJECT_STATUS.md) — что сделано и что не проверено
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/ECOSYSTEM.md](docs/ECOSYSTEM.md)
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)
- [docs/FEATURES.md](docs/FEATURES.md)
- [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
- [docs/NETWORK.md](docs/NETWORK.md)
- [docs/INSTALL.md](docs/INSTALL.md)
- [docs/UPDATE.md](docs/UPDATE.md)
- [docs/UNINSTALL.md](docs/UNINSTALL.md)
- [docs/ROLLBACK.md](docs/ROLLBACK.md)
- [docs/CAR_CHECKLIST.md](docs/CAR_CHECKLIST.md)
- [docs/TESTING.md](docs/TESTING.md)
