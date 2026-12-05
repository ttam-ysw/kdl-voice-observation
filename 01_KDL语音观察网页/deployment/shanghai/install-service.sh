#!/bin/sh
set -eu
umask 027
[ "$(hostname)" = 'iZuf6bdzax57w6b15h655vZ' ] || exit 30
release="$1"
case "$release" in /opt/kdl-observe/releases/m024-*) ;; *) exit 31;; esac
[ -f "$release/scripts/start-m024-production.mjs" ]
install -d -o root -g root -m 0755 /opt/kdl-observe/bin /etc/nginx/stream-conf.d
printf '%s\n' "$release" > /etc/kdl-observe/release-path
chmod 0640 /etc/kdl-observe/release-path
chown root:kdl /etc/kdl-observe/release-path
cat > /etc/nginx/stream-conf.d/kdl.conf <<'NGINX'
server {
    listen 443;
    listen [::]:443;
    proxy_pass 127.0.0.1:8443;
    proxy_connect_timeout 5s;
    proxy_timeout 40s;
    limit_conn perip 16;
}
NGINX
if ! grep -Fq 'include /etc/nginx/stream-conf.d/*.conf;' /etc/nginx/nginx.conf; then
    cp -p /etc/nginx/nginx.conf /etc/nginx/nginx.conf.before-kdl
    cat >> /etc/nginx/nginx.conf <<'NGINX'

stream {
    limit_conn_zone $binary_remote_addr zone=perip:1m;
    include /etc/nginx/stream-conf.d/*.conf;
}
NGINX
fi
cat > /etc/systemd/system/kdl-observe.service <<UNIT
[Unit]
Description=KDL controlled observation service
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=60
StartLimitBurst=3
[Service]
Type=simple
User=kdl
Group=kdl
WorkingDirectory=$release
EnvironmentFile=/etc/kdl-observe/service.env
ExecStartPre=/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node $release/scripts/start-m024-production.mjs --check
ExecStart=/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node $release/scripts/start-m024-production.mjs
ExecReload=/bin/kill -HUP \$MAINPID
Restart=on-failure
RestartSec=5
TimeoutStopSec=40
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
CapabilityBoundingSet=
ReadWritePaths=/var/lib/kdl/state
LimitCORE=0
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/letsencrypt/renewal-hooks/deploy/kdl-observe.sh <<'HOOK'
#!/bin/sh
set -eu
[ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/kdl-observe.cn ] || exit 0
install -o root -g kdl -m 0640 "$RENEWED_LINEAGE/fullchain.pem" /etc/kdl-observe/tls/fullchain.pem.next
install -o root -g kdl -m 0640 "$RENEWED_LINEAGE/privkey.pem" /etc/kdl-observe/tls/privkey.pem.next
mv /etc/kdl-observe/tls/fullchain.pem.next /etc/kdl-observe/tls/fullchain.pem
mv /etc/kdl-observe/tls/privkey.pem.next /etc/kdl-observe/tls/privkey.pem
if systemctl is-active --quiet kdl-observe; then systemctl reload kdl-observe; fi
HOOK
chmod 0750 /etc/letsencrypt/renewal-hooks/deploy/kdl-observe.sh
RENEWED_LINEAGE=/etc/letsencrypt/live/kdl-observe.cn /etc/letsencrypt/renewal-hooks/deploy/kdl-observe.sh
systemctl daemon-reload
nginx -t
systemctl reload nginx
printf 'KDL_SERVICE_CONFIGURED_AWAITING_LOCAL_KEY_INPUT\n'
