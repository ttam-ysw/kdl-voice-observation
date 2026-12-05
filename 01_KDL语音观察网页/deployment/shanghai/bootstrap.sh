#!/bin/sh
set -eu
umask 027
[ "$(hostname)" = 'iZuf6bdzax57w6b15h655vZ' ] || exit 30
[ "$(uname -m)" = 'x86_64' ] || exit 31
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends ca-certificates curl xz-utils nginx libnginx-mod-stream certbot ffmpeg
if ! id kdl >/dev/null 2>&1; then useradd --system --home /var/lib/kdl --shell /usr/sbin/nologin kdl; fi
install -d -o root -g root -m 0755 /opt/kdl-observe/releases /opt/kdl-observe/tools /var/lib/kdl/acme/.well-known/acme-challenge
install -d -o root -g kdl -m 0750 /etc/kdl-observe /etc/kdl-observe/tls
install -d -o kdl -g kdl -m 0700 /var/lib/kdl/state
node_version=v24.21.0
node_archive="node-${node_version}-linux-x64.tar.xz"
download_dir=$(find /var/tmp -maxdepth 1 -type d -name 'kdl-node.*' | sort | tail -n 1)
if [ -z "$download_dir" ]; then download_dir=$(mktemp -d /var/tmp/kdl-node.XXXXXX); fi
cd "$download_dir"
curl --fail --silent --show-error --retry 2 --max-time 900 -C - -O "https://nodejs.org/dist/${node_version}/${node_archive}"
curl --fail --silent --show-error --max-time 30 -o SHASUMS256.txt "https://nodejs.org/dist/${node_version}/SHASUMS256.txt"
awk -v name="$node_archive" '$2==name {print}' SHASUMS256.txt > selected.sha256
[ "$(wc -l < selected.sha256)" -eq 1 ]
sha256sum -c selected.sha256
if [ ! -d "/opt/kdl-observe/tools/node-${node_version}-linux-x64" ]; then tar -xJf "$node_archive" -C /opt/kdl-observe/tools; fi
"/opt/kdl-observe/tools/node-${node_version}-linux-x64/bin/node" --version
install -m 0644 selected.sha256 /opt/kdl-observe/tools/node-sha256.txt
cat > /etc/nginx/sites-available/kdl-observe <<'NGINX'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    access_log off;
    return 444;
}
server {
    listen 80;
    listen [::]:80;
    server_name kdl-observe.cn;
    access_log off;
    server_tokens off;
    location ^~ /.well-known/acme-challenge/ {
        root /var/lib/kdl/acme;
        default_type text/plain;
        try_files $uri =404;
    }
    location / { return 308 https://kdl-observe.cn$request_uri; }
}
NGINX
if [ -L /etc/nginx/sites-enabled/default ]; then unlink /etc/nginx/sites-enabled/default; fi
ln -sfn /etc/nginx/sites-available/kdl-observe /etc/nginx/sites-enabled/kdl-observe
nginx -t
systemctl enable nginx
systemctl reload-or-restart nginx
printf 'KDL_M024_BOOTSTRAP_READY\n'
