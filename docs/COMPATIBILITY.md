# Совместимость

Замер 1 декабря 2026 на этом Mac (darwin arm64). Файл `docs/COMPATIBILITY.measured.json` пересобирается командой `node tools/measure-xray.js` и в git не входит.

## Xray v26.11.9

Официальные архивы, sha256 из `.dgst`:

| Архив | sha256 |
|---|---|
| Xray-macos-arm64-v8a.zip | `233f0c66681cd0726f81a6b2b6ed6a5710869e312047b522e46ed53035bebd26` |
| Xray-linux-64.zip | `b651f7e1d9966ee2c1b1ee1bf8b52c72771824d3065dce96bbc8bcc19ed95f82` |

`file` для linux-64: `ELF 64-bit LSB executable, x86-64, version 1 (SYSV), statically linked, stripped`.

`strings` по этому файлу: символов `GLIBC_*` нет, есть строки `go1.27.3` и `GOAMD64=v1`. Отдельной строки `CgoEnabled=0` нет; статическая линковка — то, что сказал `file`.

`GOAMD64=v1` не требует AVX. Для Apollo Lake это подходящий базовый уровень. Сам linux-бинарь на Mac не исполнялся. На головном устройстве `xray version` ещё не запускался.

Локальный бинарь ответил: `Xray 26.11.9 … 676eaf6 (go1.27.3 darwin/arm64)`.

## `xray run -test`

Генератор DriveMedia, фиктивные ключи из `sampleMaterial()`, слушает `127.0.0.1`. Прогон на macOS-бинаре той же версии:

| Конфиг | Результат |
|---|---|
| VLESS tcp + TLS | Configuration OK |
| VLESS tcp + Reality | Configuration OK |
| VLESS grpc + TLS | Configuration OK, предупреждение: gRPC deprecated |
| VLESS httpupgrade + TLS | Configuration OK, предупреждение: HTTPUpgrade deprecated |
| VLESS xhttp + TLS | Configuration OK |
| Hysteria 2 | Configuration OK |
| WireGuard outbound | Configuration OK, предупреждение: built-in TCP/IP stack |

Предупреждения относятся к версии 26.11.9: gRPC и HTTPUpgrade Xray просит заменять на XHTTP. Форма JSON принята. Рабочий туннель до сервера не поднимался. Hysteria и WireGuard на машине не подтверждены.

## Платформа службы

Служба рассчитана на jap-node22 (Node 22), не на системный Node 8 OAP-приложений. В unit нет `CAP_NET_ADMIN`. Сокет управления и egress — только локальные.

Пакет требует по манифесту `mgu-deploy` 0.7.0 и `jap-node22` 22.23.4. yt-dlp и Python в зависимости не записаны: они не внутри пакета. Если `yt-dlp` нет в `PATH` пользователя службы, поиск вернёт `YTDLP_MISSING`.

## Что этот отчёт не утверждает

Головное устройство этот репозиторий не видел. Совпадение `file` и `GOAMD64=v1` — причина положить бинарь в пакет и дать `check.sh` выполнить `xray version` на машине. Если эта команда не пройдёт, установка откатится. Это и есть проверка, которой здесь нет.
