"""Offline regression for nginx reloading while the localhost service is healthy."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('observation_release', Path(__file__).with_name('publish-observation-ui.py'))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


def response(status, build=''):
    return SimpleNamespace(returncode=0, stdout=f'HTTP/1.1 {status}\nX-KDL-Build-Sha256: {build}\n\n{status}')


class EdgeChecks(unittest.TestCase):
    def test_previous_public_rules_are_verified_in_order(self):
        def resources(old, new, retained):
            name = new['pin']
            if name == release.RECORDING_STARTUP:
                self.assertIn(release.OBSERVATION_UI, retained)
            return name.encode(), {name: 'digest'}
        with patch.object(release, 'describe', side_effect=lambda directory, pin: {'pin':pin}), patch.object(release, 'retained_resources', side_effect=resources):
            rules = (release.OBSERVATION_UI + '\n' + release.RECORDING_STARTUP).encode()
            self.assertEqual(release.previous_resources({'pin':release.RECORDING_STARTUP},rules),
                             ({release.OBSERVATION_UI:'digest',release.RECORDING_STARTUP:'digest'},2))
            with self.assertRaisesRegex(RuntimeError,'PREVIOUS_RESOURCE_RULES_CHANGED'):
                release.previous_resources({'pin':release.RECORDING_STARTUP},release.RECORDING_STARTUP.encode())

            pins = release.BASE_PINS[1:]
            three_rules = '\n'.join(pins).encode()
            self.assertEqual(release.previous_resources({'pin':pins[-1]}, three_rules),
                             ({pin:'digest' for pin in pins}, 3))
            with self.assertRaisesRegex(RuntimeError, 'PREVIOUS_RESOURCE_RULES_CHANGED'):
                release.previous_resources({'pin':pins[-1]}, rules)

    def test_existing_asset_location_is_not_duplicated(self):
        path = 'app/_nuxt/previous.js'
        with patch.object(release.up, 'read_json', side_effect=[{'files':{path:'same'}},{'files':{}}]):
            rules, probes = release.retained_resources({'frontendStage':'old'},{'frontendStage':'new','pin':'next'}, {path:'same'})
        self.assertNotIn(b'location =',rules)
        self.assertEqual(probes,{})

    def test_refuses_changed_bytes_under_existing_asset_url(self):
        path = 'app/_nuxt/previous.js'
        with patch.object(release.up,'read_json',side_effect=[{'files':{}},{'files':{path:'changed'}}]):
            with self.assertRaisesRegex(RuntimeError,'HASHED_ASSET_COLLISION'):
                release.retained_resources({'frontendStage':'old'},{'frontendStage':'new','pin':'next'}, {path:'same'})

    def test_open_waits_for_correct_release_after_maintenance(self):
        with patch.object(release.subprocess, 'run', side_effect=[response(503), response(200,'earlier'), response(200,'expected')]) as get, patch.object(release.time,'sleep'):
            release.wait_edge('expected')
        self.assertEqual(get.call_count, 3)

    def test_stop_waits_for_maintenance_to_reach_listener(self):
        with patch.object(release.subprocess, 'run', side_effect=[response(200,'earlier'), response(503)]) as get, patch.object(release.time,'sleep'):
            release.wait_edge()
        self.assertEqual(get.call_count, 2)

    def test_wrong_version_does_not_pass(self):
        with patch.object(release.subprocess, 'run', return_value=response(200,'earlier')), patch.object(release.time,'monotonic', side_effect=[0,1,22]), patch.object(release.time,'sleep'):
            with self.assertRaisesRegex(RuntimeError,'PUBLIC_ENTRY_NOT_READY:200'):
                release.wait_edge('expected')


if __name__ == '__main__':
    unittest.main()
