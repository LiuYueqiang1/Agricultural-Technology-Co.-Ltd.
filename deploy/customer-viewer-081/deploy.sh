#!/bin/bash
set -euo pipefail
# Code-only update. Never source, print or replace the existing secret config / DB.
task_package=${1:?archive}; task_commit=${2:?commit}; task_digest=${3:?sha256}
[[ "$task_package" =~ ^/tmp/xydf-viewer-081-[a-zA-Z0-9.-]+\.tar\.gz$ ]]
[[ "$task_commit" =~ ^[a-f0-9]{40}$ && "$task_digest" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$task_digest" "$task_package" | sha256sum -c -
task_base=/opt/xydf-proposal-push-080
task_old=$(readlink -f "$task_base/current")
test "$(cat "$task_old/.source-commit")" = f39bbff5a85929f8a0fbc11a1914db54577c019e
test "$(readlink -f /var/www/xydf/current)" = /var/www/xydf/releases/20261116-quote-03
test "$(cat /var/www/xydf/current/.source-commit)" = c70dac3940dc0f60b1705ada4aba797b6a75bcb4
task_catalog_before=$(sha256sum /var/lib/xydf-quote/catalog.json | cut -d' ' -f1)
test "$task_catalog_before" = 557550dfeaf89ca0e57d18b3112452bf8b6ef535b768f71d02f481b7a652f516
test -f /etc/xydf-proposal-push-080.env
test -f /var/lib/xydf-proposal-push-080/publications.sqlite
test "$(systemctl is-active xydf-quote)" = active
task_quote_pid=$(systemctl show xydf-quote -p MainPID --value)
task_config=/etc/nginx/conf.d/xydf.conf
task_stamp=$(date +%Y%m%d-%H%M%S)
task_release=$task_base/releases/$task_stamp-081-${task_commit:0:7}
task_stage=$task_base/staging-$task_stamp-081
task_backup=$task_config.pre-081-$task_stamp.bak
task_dropin=/etc/systemd/system/xydf-proposal-push-080.service.d/customer-viewer-081.conf
test ! -e "$task_dropin"
! grep -q 'xydf-proposal-viewer-081.conf' "$task_config"
mkdir -p "$task_release" "$task_stage"
tar -xzf "$task_package" -C "$task_stage"
for task_file in server.mjs handler.mjs store.mjs protocol.mjs customer-access.mjs customer-handler.mjs; do
  install -m 0644 "$task_stage/server/proposal-publications/$task_file" "$task_release/$task_file"
done
cp -a "$task_stage/server/proposal-publications/public" "$task_release/public"
find "$task_release/public" -type d -exec chmod 0755 {} +
find "$task_release/public" -type f -exec chmod 0644 {} +
printf '%s\n' "$task_commit" > "$task_release/.source-commit"
for task_file in "$task_release"/*.mjs; do /opt/xydf-node/current/bin/node --check "$task_file"; done
cp -p "$task_config" "$task_backup"
task_switched=0
rollback_on_error() {
  task_error=$?
  trap - ERR
  cp -p "$task_backup" "$task_config"
  if test "$task_switched" = 1; then
    ln -s "$task_old" "$task_base/.current-rollback-$task_stamp"
    mv -Tf "$task_base/.current-rollback-$task_stamp" "$task_base/current"
  fi
  if test -e "$task_dropin"; then mv "$task_dropin" "$task_dropin.disabled-$task_stamp"; fi
  systemctl daemon-reload
  systemctl restart xydf-proposal-push-080
  nginx -t && systemctl reload nginx
  printf '081 failed; previous code/config restored. Database retained.\n'
  exit "$task_error"
}
trap rollback_on_error ERR
mkdir -p "$(dirname "$task_dropin")"
printf '[Service]\nEnvironment=XYDF_CUSTOMER_VIEWER_REVISION=081\n' > "$task_dropin"
ln -s "$task_release" "$task_base/.current-next-$task_stamp"
mv -Tf "$task_base/.current-next-$task_stamp" "$task_base/current"
task_switched=1
systemctl daemon-reload
systemctl restart xydf-proposal-push-080
for task_attempt in 1 2 3 4 5; do
  if curl --noproxy '*' -fsS http://127.0.0.1:8793/quote-test-073/ >/dev/null 2>&1; then break; fi
  sleep 1
done
curl --noproxy '*' -fsS http://127.0.0.1:8793/quote-test-073/ >/dev/null
install -m 0644 "$task_stage/deploy/customer-viewer-081/nginx-snippet.conf" /etc/nginx/snippets/xydf-proposal-viewer-081.conf
/opt/xydf-node/current/bin/node --input-type=module -e '
import fs from "node:fs";
const file="/etc/nginx/conf.d/xydf.conf",old=fs.readFileSync(file,"utf8");
const anchor="    include /etc/nginx/snippets/xydf-proposal-push-080.conf;";
const addition="    include /etc/nginx/snippets/xydf-proposal-viewer-081.conf;";
if(old.includes(addition)||old.split(anchor).length!==2)throw new Error("Nginx baseline changed");
fs.writeFileSync(file+".081-next",old.replace(anchor,anchor+"\n"+addition),{mode:0o644});
fs.renameSync(file+".081-next",file);'
nginx -t
systemctl reload nginx
# Nginx reload returns before replacement workers necessarily accept connections.
# Probe with fresh connections; do not roll back on an old worker's transient 404.
task_ready=0
for task_attempt in $(seq 1 15); do
  if curl --noproxy '*' -fsS --resolve xydf.com.cn:443:127.0.0.1 https://xydf.com.cn/quote-test-073/ >/dev/null 2>&1; then
    task_ready=$((task_ready+1))
    if test "$task_ready" -ge 3; then break; fi
  else task_ready=0
  fi
  sleep 1
done
test "$task_ready" -ge 3
curl --noproxy '*' -fsS --resolve xydf.com.cn:443:127.0.0.1 https://xydf.com.cn/api/quote-health
curl --noproxy '*' -fsS --resolve xydf.com.cn:443:127.0.0.1 https://xydf.com.cn/api/proposal-push-health
test "$(sha256sum /var/lib/xydf-quote/catalog.json | cut -d' ' -f1)" = "$task_catalog_before"
test "$(systemctl show xydf-quote -p MainPID --value)" = "$task_quote_pid"
systemctl is-active nginx xydf-quote xydf-proposal-push-080
printf '\nrelease=%s\nprevious=%s\nnginx_backup=%s\nquote_pid=%s\ncatalog_sha256=%s\n' "$task_release" "$task_old" "$task_backup" "$task_quote_pid" "$task_catalog_before"
trap - ERR
