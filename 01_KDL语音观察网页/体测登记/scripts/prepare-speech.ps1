param([string]$Directory)
$ErrorActionPreference='Stop'
New-Item -ItemType Directory -Path $Directory -Force | Out-Null
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
try{
  $installed=$voice.GetInstalledVoices() | Where-Object {$_.VoiceInfo.Culture.Name -eq 'zh-CN'} | Select-Object -First 1
  if(-not $installed){throw 'CHINESE_SYNTHETIC_VOICE_UNAVAILABLE'}
  $voice.SelectVoice($installed.VoiceInfo.Name)
  $voice.Rate=-2
  foreach($sample in @(@('run','四分二十秒。'),@('jump','二百三十五厘米。'))){
    $voice.SetOutputToWaveFile((Join-Path $Directory ($sample[0]+'.wav')))
    $voice.Speak($sample[1]);$voice.SetOutputToNull()
  }
}finally{$voice.Dispose()}
Write-Output 'Two anonymous synthetic speech fixtures generated.'
