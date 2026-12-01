# Установка

Источник для машины: в MGU Store добавить `zitalek11/drivemedia` и выбрать **Releases**. Store берёт релиз `catalog`. Это установка фоновой службы. Экрана YouTube она не даёт. На этот Mac `activate.sh` без тестового DESTDIR не выполняется.

## Что лежит в пакете

`dist/dm-drivemedia@0.1.0.tgz` после `node tools/pack.js`:

- `component.json` в корне архива
- `files/` — служба, скрипты, `xray`, лицензии
- `units/dm-drivemedia.service`

`dist/catalog.json` (схема 2) содержит размер и sha256. Store сверяет их до установки. Поле `url` сейчас равно имени файла. Для релиза GitHub его меняют на `browser_download_url` ассета. Иконка `dist/dm-drivemedia.png`, не больше 128 КиБ.

Зависимости каталога: `mgu-deploy` 0.7.0, `jap-node22` 22.23.4. Головное устройство — ID7.

## Что сделает Store

1. Распакует файлы в `/var/opt/dm-drivemedia/versions/0.1.0/` и поставит ссылку `current`.
2. Положит unit в `/etc/systemd/system`.
3. Запустит `activate.sh` от root. Скрипт создаёт пользователя `dm-drivemedia` с uid 39941, только если имя и uid свободны, и пишет uid в `/var/opt/dm-drivemedia/state/internet-uids`. Если uid занят, скрипт выходит с ошибкой и установку откатывают.
4. Через несколько секунд unit должен быть в работе, затем `check.sh` проверяет синтаксис `service.js` и `engine.js` на jap-node22 и, если бинарь на месте, `xray version`.

Новый unit может не стартовать до следующей загрузки головного устройства: recmgr читает список при загрузке. До этой перезагрузки Store может показывать пакет как ожидающий. Это штатное поведение установщика, не обход.

`activate.sh` не меняет маршруты, не трогает другие приложения и на машине без `/var/opt/mgu-deploy` сразу выходит с кодом 2.

## Локальная репетиция

`tools/install.js` копирует дерево в переданный каталог и вызывает `activate.sh` с `DRIVEMEDIA_DESTDIR`. Тест `test/install.test.js` так проверяет установку 0.1.0, обновление до 0.1.1, откат и удаление. Это не установка на BMW.
