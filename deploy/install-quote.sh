#!/usr/bin/env bash
set -euo pipefail
release=/var/www/xydf/releases/20261115-quote-01
old=$(readlink -f /var/www/xydf/current)
case "$old" in /var/www/xydf/releases/*) ;; *) echo 'Unexpected current release'; exit 1;; esac
test -s /etc/xydf-quote.env
test -f /tmp/xydf-quote-01.tar.gz
install -d -m 755 "$release" /etc/nginx/snippets /opt/xydf-node
\cp -aLf "$old/." "$release/"
tar -xzf /tmp/xydf-quote-01.tar.gz -C "$release"
test -s "$release/quote/index.html"
test -s "$release/server/server.mjs"

if [ ! -x /opt/xydf-node/current/bin/node ]; then
  runtime_tmp=$(mktemp -d /tmp/xydf-node-XXXXXX)
  curl -fsSL --retry 2 --connect-timeout 10 --max-time 120 https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o "$runtime_tmp/SHASUMS256.txt"
  runtime_file=$(awk '$2 ~ /^node-v24\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz$/ {print $2; exit}' "$runtime_tmp/SHASUMS256.txt")
  test -n "$runtime_file"
  curl -fSL --retry 2 --connect-timeout 10 --max-time 180 "https://nodejs.org/dist/latest-v24.x/$runtime_file" -o "$runtime_tmp/$runtime_file"
  (cd "$runtime_tmp" && awk -v file="$runtime_file" '$2 == file' SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$runtime_tmp/$runtime_file" -C /opt/xydf-node
  ln -sfn "/opt/xydf-node/${runtime_file%.tar.xz}" /opt/xydf-node/current
fi
/opt/xydf-node/current/bin/node --check "$release/server/server.mjs"
/opt/xydf-node/current/bin/node --check "$release/server/quote-service.mjs"
id xydf-quote >/dev/null 2>&1 || useradd --system --home-dir /var/lib/xydf-quote --shell /sbin/nologin xydf-quote
install -d -o xydf-quote -g xydf-quote -m 700 /var/lib/xydf-quote
install -m 644 "$release/deploy/xydf-quote.service" /etc/systemd/system/xydf-quote.service
install -m 644 "$release/deploy/quote-api.locations.conf" /etc/nginx/snippets/xydf-quote-api.conf

config=/etc/nginx/conf.d/xydf.conf
backup=/etc/nginx/conf.d/xydf.conf.pre-quote-20261115-01
test -s "$backup" || \cp -p "$config" "$backup"
rollback() {
  ln -sfn "$old" /var/www/xydf/current
  \cp -p "$backup" "$config"
  systemctl stop xydf-quote || true
  nginx -t && systemctl reload nginx
  echo QUOTE_RELEASE_ROLLED_BACK
}
trap rollback ERR
if ! grep -q 'include /etc/nginx/snippets/xydf-quote-api.conf;' "$config"; then
  # Insert only into the canonical HTTPS server, after its root line.
  awk '{print} /^    root \/var\/www\/xydf\/current;/ {print "    include /etc/nginx/snippets/xydf-quote-api.conf;"}' "$config" > "$config.quote-next"
  mv -f "$config.quote-next" "$config"
fi
printf '%s\n' 'limit_req_zone $binary_remote_addr zone=xydf_quote_catalog:10m rate=120r/m;' 'limit_req_zone $binary_remote_addr zone=xydf_quote_post:10m rate=30r/m;' > /etc/nginx/conf.d/00-xydf-quote-rates.conf
nginx -t
ln -sfn "$old" /var/www/xydf/previous
ln -sfn "$release" /var/www/xydf/.quote-current-01
mv -Tf /var/www/xydf/.quote-current-01 /var/www/xydf/current
systemctl daemon-reload
systemctl enable --now xydf-quote
for attempt in 1 2 3 4 5; do
  if curl -fsS --max-time 3 http://127.0.0.1:8787/api/quote-health; then break; fi
  sleep 1
done
curl -fsS --max-time 3 http://127.0.0.1:8787/api/quote-health >/dev/null
systemctl reload nginx
curl -fsS --max-time 10 https://xydf.com.cn/quote/ >/dev/null
trap - ERR
echo QUOTE_RELEASE_OK
echo "Previous release: $old"
