"""Package only eight reviewed runtime files, never workspace data."""
from pathlib import Path
import hashlib
import json
import tarfile
import zipfile
import io
import wave

root = Path(__file__).resolve().parent
assets = ['index.html', 'base.css', 'demo.css', 'icons.js', 'motion.js', 'demo.js', 'kdl-logo.png', 'sample.wav']
report = json.loads((root / 'motion-local-verification.json').read_text(encoding='utf-8'))
assert all(x['pass'] is True for x in report['results'])
assert report['physicalPhoneTest'] is False
assert all(x['pass'] is True for x in json.loads((root / 'motion-local-detail.json').read_text(encoding='utf-8'))['results'])
for engine in ['chromium', 'webkit']:
    with zipfile.ZipFile(root / (engine + '-demo-materials.zip')) as z:
        assert z.testzip() is None
        names = z.namelist()
        assert len(names) == 3
        wav = next(n for n in names if n.endswith('.wav'))
        with wave.open(io.BytesIO(z.read(wav))) as audio:
            assert (audio.getnchannels(), audio.getsampwidth(), audio.getframerate(), audio.getnframes()) == (1, 2, 16000, 384000)
archive = root / 'interview-demo-motion-20261026-v2.tar.gz'
with tarfile.open(archive, 'w:gz') as tar:
    for name in assets:
        assert (root / name).is_file() and not (root / name).is_symlink()
        tar.add(root / name, arcname=name, recursive=False)
data = {'scope': 'FICTIONAL_INTERACTIVE_DEMO', 'archive': archive.name,
        'sha256': hashlib.sha256(archive.read_bytes()).hexdigest(),
        'files': {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in assets},
        'localChecks': len(report['results']), 'layouts': len(report['layouts']),
        'zipCrcAndWaveFormatVerified': True, 'physicalPhoneTest': False}
(root / 'motion-publication-build.json').write_text(json.dumps(data, indent=2), encoding='utf-8')
print(json.dumps(data))
