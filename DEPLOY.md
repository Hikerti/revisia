# Развёртывание GR кофе на Linux VPS

Приложение запускается в одном Docker-контейнере. Caddy принимает HTTPS, а SQLite хранится в отдельном каталоге на диске сервера. При отключённой почте владелец входит в перенесённый кабинет или создаёт первый аккаунт по одноразовому коду.

## 1. Подготовить сервер и домен

Подойдёт Ubuntu 24.04 LTS с доступом по SSH. Установите [Docker Engine](https://docs.docker.com/engine/install/ubuntu/) и [Caddy](https://caddyserver.com/docs/install#debian-ubuntu-raspbian), затем проверьте `sudo docker version` и `caddy version`. Направьте DNS-запись `A` выбранного домена или поддомена на публичный IPv4 сервера. Откройте TCP 80 и 443 в сетевых настройках VPS и файрволе сервера, сохранив доступ по SSH. В примерах замените `inventory.example.com` на фактический домен.

На сервере выполните от пользователя с `sudo`:

```sh
git clone https://github.com/Hikerti/revisia.git
cd revisia
sudo install -d -m 700 /srv/revisia/data
sudo install -m 600 /dev/null /srv/revisia/app.env
```

Путь `/srv/revisia/app.env` создаётся пустым при первой настройке. При обновлениях используйте уже существующий файл.

## 2. Установить базу и секрет Aqsi

Для запуска с нуля установите подготовленную базу с одним кафе и настройками Aqsi в `/srv/revisia/data/gr-coffee.sqlite`. Установите соответствующий файл окружения в `/srv/revisia/app.env`. Оба файла должны иметь права `0600`. Приложение начнёт импорт каталога и чеков за последние семь дней после запуска. Для переноса существующего кабинета выполните следующие шаги.

1. Владелец кабинета меняет начальный пароль через **Настройки → Пароль аккаунта**. Для существующего аккаунта `demo@gr.local` сервер проверяет, что смена пароля записана в аудит. Сделайте копию после смены пароля.
2. В локальном проекте выполните `npm run backup`. Команда выведет путь к согласованной копии SQLite. Перед переключением команды на новый адрес договоритесь, что после финального бэкапа записи будут вестись только в одном кабинете.
3. Передайте файл копии на сервер по SSH. Например, `scp /путь/к/backup.sqlite deploy@IP_СЕРВЕРА:~/revisia-backup.sqlite`. На сервере установите его в каталог данных до запуска контейнера:

   ```sh
   sudo install -m 600 ~/revisia-backup.sqlite /srv/revisia/data/gr-coffee.sqlite
   ```

4. Откройте `sudoedit /srv/revisia/app.env` и заполните настройки. `ENCRYPTION_KEY` возьмите из локального `.env` и передайте через защищённый канал. Этот же ключ нужен для расшифровки подключения Aqsi из перенесённой базы. Храните отдельную закрытую копию ключа и базы.

   ```dotenv
   NODE_ENV=production
   HOST=0.0.0.0
   PORT=3001
   DATABASE_PATH=/data/gr-coffee.sqlite
   APP_URL=https://inventory.example.com
   TRUST_PROXY=1
   MAIL_DISABLED=true
   ENCRYPTION_KEY=ВСТАВЬТЕ_ТЕКУЩЕЕ_ЗНАЧЕНИЕ
   ```

`APP_URL` должен совпадать с внешним адресом кабинета. Установите права `0600` на любой временный файл с базой. Храните базу и настройки вне Git и вне Docker-образа.

## 3. Запустить приложение и HTTPS

В клонированном репозитории выполните:

```sh
sudo docker build -t revisia:current .
sudo docker run -d --name revisia --restart unless-stopped --init \
  --stop-timeout 35 \
  --env-file /srv/revisia/app.env \
  --mount type=bind,source=/srv/revisia/data,target=/data \
  -p 127.0.0.1:3001:3001 \
  revisia:current node --import tsx server/index.ts
curl -fsS http://127.0.0.1:3001/health
```

На сервере с 1 ГБ RAM при необходимости соберите образ на другой машине под архитектуру VPS. Перенесите его с помощью `docker save` и `docker load`, затем выполните ту же команду `docker run`. [Сборка образов под нужную платформу](https://docs.docker.com/build/building/multi-platform/).

Добавьте блок в `/etc/caddy/Caddyfile`, сохранив существующие настройки других сайтов:

```caddyfile
inventory.example.com {
    reverse_proxy 127.0.0.1:3001
}
```

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
curl -fsS https://inventory.example.com/health
```

Обе проверки `/health` должны вернуть `{"ok":true}`. Для новой базы с одним кафе выпустите код первого аккаунта:

```sh
sudo docker exec revisia npm run --silent setup:owner
```

Передайте код владельцу по закрытому каналу. Он действует один час. Владелец открывает кабинет, нажимает **Создать первый аккаунт**, вводит код, свой email и пароль. Новый код отменяет предыдущий, а после создания первого аккаунта выпуск кодов отключается.

После входа проверьте товары и остатки, затем выполните обновление Aqsi и убедитесь, что время обмена изменилось. При ошибке смотрите `sudo docker logs --tail 100 revisia` и `sudo journalctl -u caddy -n 100`. [Обратный прокси Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy).

## 4. Обновлять и восстанавливать

Приложение создаёт согласованные копии SQLite перед запуском с существующей базой и затем каждые 24 часа. Копии появляются в `/srv/revisia/data/backups`. Переносите их в отдельное закрытое хранилище.

Перед обновлением сохраните образ и сделайте резервную копию. Команда `npm run backup` выведет имя файла внутри `/data/backups`, которому соответствует файл на диске сервера. Запишите это имя для отката.

```sh
sudo docker tag revisia:current revisia:previous
git pull --ff-only
sudo docker build -t revisia:current .
sudo docker exec revisia npm run backup
sudo docker stop revisia
sudo docker rm revisia
```

Повторите `docker run` и проверки из шага 3. Для отката остановите и удалите контейнер новой версии. Восстановите копию, сделанную перед обновлением, сохранив текущий файл базы, затем запустите прежний образ:

```sh
sudo docker run --rm \
  --env-file /srv/revisia/app.env \
  --mount type=bind,source=/srv/revisia/data,target=/data \
  revisia:previous npm run restore -- /data/backups/ИМЯ_КОПИИ.sqlite --server-stopped
sudo docker tag revisia:previous revisia:current
```

Повторите запуск из шага 3. Восстановление вернёт данные на момент создания копии. Изменения, сделанные после этого момента, останутся в сохранённом файле базы `.before-restore`.

## Действующая установка на Debian VPS

На сервере GR кофе приложение запускается напрямую через systemd. Сборка для Linux x86-64 с Node.js находится в `/srv/revisia/app`, SQLite в `/srv/revisia/data`, файл окружения в `/srv/revisia/app.env`. Служба `revisia` слушает только `127.0.0.1:3001`. Служба `revisia-caddy` использует `/etc/revisia/Caddyfile`, перенаправляет HTTP на HTTPS и обновляет сертификат для IP автоматически.

Проверка служб и резервная копия перед обновлением:

```bash
sudo systemctl status revisia revisia-caddy
curl -fsS http://127.0.0.1:3001/health
sudo bash -ec 'set -a; source /srv/revisia/app.env; set +a; cd /srv/revisia/app; runuser -u revisia -- ./bin/node --import tsx scripts/backup.ts'
```

Подготовьте каталог сборки с Linux-версией Node.js и совместимым `better-sqlite3`. Из корня репозитория выполните:

```bash
docker build --platform linux/amd64 -t revisia:linux .
container=$(docker create --platform linux/amd64 revisia:linux)
release=$(mktemp -d)
mkdir "$release/bin"
docker cp "$container:/app/." "$release"
docker cp "$container:/usr/local/bin/node" "$release/bin/node"
docker rm "$container"
tar -C "$release" -czf revisia-linux-amd64.tar.gz .
```

Передайте архив на сервер. Остановите `revisia`, сохраните прежний `/srv/revisia/app`, распакуйте архив в новый каталог `/srv/revisia/app` с владельцем `root:revisia` и правами для чтения и запуска группой `revisia`. Запустите службу и проверьте `/health` снаружи. Если новая версия меняет схему базы, для отката используйте сохранённую согласованную копию.

Выпуск нового кода для ещё не зарегистрированного владельца:

```bash
sudo bash -ec 'set -a; source /srv/revisia/app.env; set +a; cd /srv/revisia/app; runuser -u revisia -- ./bin/node --import tsx scripts/setup-owner.ts'
```
