"""Offline guards for the separately reviewed backend release pair."""
import copy,importlib.util,json
from pathlib import Path
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('batch1',HERE/'publish-interview-batch1-20261108.py')
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
APP=HERE.parents[2]/'app'
ROOTS=[APP/'dist-application/releases'/v for v in ('20261031114221691-c962b1b7-0735-4bb0-bb79-17e0f128f603','20261108111608883-3c6fd386-0dc1-473a-a57a-1fa36211f1c2')]
def version(root,pin):return {'directory':str(root),'pin':pin,'manifest':json.loads((root/'application-release.json').read_text())}
def component(version,role):
 ref=version['manifest']['components'][role]
 return Path(version['directory'])/ref['home']/ref.get('directory','releases/'+ref['releaseId'])

class Guards(unittest.TestCase):
 def setUp(self):self.old,self.new=[version(r,p) for r,p in zip(ROOTS,(b.OLD,b.NEW))]
 def test_exact_frozen_pair_passes_all_source_and_file_allowlists(self):
  with patch.object(b,'component_root',side_effect=component):b.check_pair(self.old,self.new)
 def test_worker_release_path_has_no_frontend_directory_field(self):
  ref=self.new['manifest']['components']['worker']
  self.assertNotIn('directory',ref)
  self.assertEqual(b.component_root(self.new,'worker'),Path(self.new['directory'])/'bundle'/ref['home']/'releases'/ref['releaseId'])
 def test_another_new_release_is_rejected(self):
  self.new['pin']='f'*64
  with self.assertRaisesRegex(RuntimeError,'UNREVIEWED_RELEASE_PAIR'):b.check_pair(self.old,self.new)
 def test_changed_legacy_is_rejected(self):
  self.new['manifest']['tuple']['legacy']='changed'
  with self.assertRaisesRegex(RuntimeError,'LEGACY_FRONTEND_CHANGED'):b.check_pair(self.old,self.new)
 def test_changed_execution_role_is_rejected(self):
  self.new['manifest']['compatibility']['taskExecution']='inline'
  with self.assertRaisesRegex(RuntimeError,'TASK_EXECUTION_CHANGED'):b.check_pair(self.old,self.new)
 def test_unreviewed_source_is_rejected(self):
  old_inputs=b.inputs
  def corrupted(root,role):
   result=old_inputs(root,role)
   if str(ROOTS[1]) in str(root):result['backend/unrelated.mts']='extra'
   return result
  with patch.object(b,'component_root',side_effect=component),patch.object(b,'inputs',side_effect=corrupted):
   with self.assertRaisesRegex(RuntimeError,'UNREVIEWED_INPUT'):b.check_pair(self.old,self.new)
 def test_nitro_check_uses_each_sealed_version_and_keeps_provider_state(self):
  with patch.object(b.up,'read_json',return_value={'sha256':'new-nitro'}),patch.object(b,'original_running') as check:
   b.check_running({}, {'apiRoot':'fake'}, {'nitroSha256':'old','voiceprintCloud':{'enabled':True}})
   self.assertEqual(check.call_args.args[2],{'nitroSha256':'new-nitro','voiceprintCloud':{'enabled':True}})
 def test_all_four_prior_asset_blocks_required(self):
  with patch.object(b.ui,'BASE_PINS',(*b.ui.BASE_PINS,b.OLD)),patch.object(b.ui,'describe',side_effect=lambda d,p:{'pin':p}),patch.object(b.ui,'retained_resources',side_effect=lambda a,c,i:(c['pin'].encode(),{c['pin']:'hash'})):
   pins=[b.ui.OBSERVATION_UI,b.ui.RECORDING_STARTUP,b.ui.SPEAKER_CONFIRMATION,b.OLD]
   found,count=b.previous_resources({'pin':b.OLD},'\n'.join(pins).encode())
   self.assertEqual(count,4);self.assertEqual(len(found),4)
   with self.assertRaisesRegex(RuntimeError,'PREVIOUS_RESOURCE_RULES_CHANGED'):b.previous_resources({'pin':b.OLD},'\n'.join(pins[:-1]).encode())
 def test_running_original_operations_block_update(self):
  class DB:
   def __enter__(self):return self
   def __exit__(self,*args):pass
   def execute(self,sql):return [(json.dumps({'state':'running'}),)]
  with patch.object(b,'original_idle'),patch.object(b.up,'readonly_database',return_value=DB()):
   with self.assertRaisesRegex(RuntimeError,'RUNNING_INTERVIEW_OPERATION'):b.check_idle()
 def derived_fixture(self):
  original={'revision':2,'state':'completed','lastSequence':1,'turns':[{'id':'t','firstFinal':{'text':'original'},'audio':{'startMs':0,'endMs':1000},'chunkIds':['c'],'quality':None}]}
  reading={'method':'pcm-periodicity-aligned-final-v1','startMs':0,'endMs':1000,'sources':[{'id':'c','sha256':'a'*64}],'clear':None,'overlap':None,'stable':True,'effectiveVoiceMs':400}
  derived=copy.deepcopy(original);derived['revision']=3;derived['turns'][0]['readings']=[reading]
  derived['turns'][0]['quality']={k:reading[k] for k in ('clear','overlap','stable','effectiveVoiceMs')}
  return original,derived
 def test_only_new_derived_acoustic_fields_allowed_in_private_copy(self):
  a,z=self.derived_fixture();self.assertEqual(b.verify_derived_row(a,z),1)
 def test_original_transcript_change_is_not_a_derived_field(self):
  a,z=self.derived_fixture();z['turns'][0]['firstFinal']['text']='changed'
  with self.assertRaisesRegex(RuntimeError,'REHEARSAL_ORIGINAL_FIELDS_CHANGED'):b.verify_derived_row(a,z)
 def test_existing_quality_and_revision_cannot_be_rewritten(self):
  a,z=self.derived_fixture();a['turns'][0]['quality']={'clear':False}
  with self.assertRaisesRegex(RuntimeError,'REHEARSAL_EXISTING_QUALITY_CHANGED'):b.verify_derived_row(a,z)
  a,z=self.derived_fixture();z['revision']=4
  with self.assertRaisesRegex(RuntimeError,'REHEARSAL_REVISION_CHANGED'):b.verify_derived_row(a,z)
 def test_new_reading_cannot_point_at_a_different_recording(self):
  a,z=self.derived_fixture();z['turns'][0]['readings'][0]['sources'][0]['id']='other'
  with self.assertRaisesRegex(RuntimeError,'REHEARSAL_READING_SOURCE_CHANGED'):b.verify_derived_row(a,z)

if __name__=='__main__':unittest.main()
