#!/bin/sh
set -eu
[ "$(hostname)" = 'iZuf6bdzax57w6b15h655vZ' ] || exit 30
install -d -m 0755 /var/lib/kdl/acme/.well-known/acme-challenge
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
systemctl reload nginx
certbot certonly --webroot -w /var/lib/kdl/acme -d kdl-observe.cn --cert-name kdl-observe.cn --non-interactive --agree-tos --register-unsafely-without-email
openssl x509 -in /etc/letsencrypt/live/kdl-observe.cn/cert.pem -noout -subject -issuer -dates -fingerprint -sha256
systemctl is-enabled certbot.timer
