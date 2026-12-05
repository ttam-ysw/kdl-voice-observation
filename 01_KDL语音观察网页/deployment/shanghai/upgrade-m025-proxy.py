"""Allow shared classroom NAT while retaining bounded TCP admission."""
import json, pathlib, subprocess
path=pathlib.Path('/etc/nginx/stream-conf.d/kdl.conf')
old=path.read_bytes()
assert b'limit_conn perip 16;' in old or b'limit_conn perip 64;' in old
backup=path.with_name('kdl.conf.before-m025')
if not backup.exists():backup.write_bytes(old)
try:
    path.write_bytes(old.replace(b'limit_conn perip 16;',b'limit_conn perip 64;'))
    subprocess.run(['nginx','-t'],check=True,capture_output=True)
    subprocess.run(['systemctl','reload','nginx'],check=True,capture_output=True)
    print(json.dumps({'perIpConnections':64,'reload':'passed','applicationTaskLimit':20}))
except Exception:
    path.write_bytes(old)
    subprocess.run(['systemctl','reload','nginx'],check=False,capture_output=True)
    raise SystemExit('PROXY_UPDATE_FAILED_RESTORED')
