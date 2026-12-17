param([string]$unsigned,[string]$dst,[string]$expected)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security.Cryptography.Pkcs
function HexString([byte[]]$b){[BitConverter]::ToString($b).Replace('-','').ToLowerInvariant()}
$sha=[Security.Cryptography.SHA256]::Create()
if((Get-FileHash -LiteralPath $unsigned -Algorithm SHA256).Hash -ne $expected){throw 'Unsigned file changed'}
$r=@{installer=@{bytes=(Get-Item -LiteralPath $unsigned).Length}}
$a=Get-AuthenticodeSignature -LiteralPath $dst
if(!$a.SignerCertificate -or $a.SignerCertificate.NotAfter -lt (Get-Date)){throw 'Invalid signing identity'}
if($a.Status -ne 'Valid' -and $a.StatusMessage -notmatch 'root certificate which is not trusted'){throw 'Invalid chain'}
$thumb=$a.SignerCertificate.Thumbprint
if($env:ERAFIELD_WINDOWS_CERT_SHA256 -notmatch '^[a-f0-9]{64}$' -or (HexString $sha.ComputeHash($a.SignerCertificate.RawData)) -ne $env:ERAFIELD_WINDOWS_CERT_SHA256){throw 'Signer mismatch'}
$b=[IO.File]::ReadAllBytes($dst)
$pe=[BitConverter]::ToInt32($b,60)
$opt=$pe+24
$cs=$opt+64
$magic=[BitConverter]::ToUInt16($b,$opt)
if($magic -ne 267){throw "Unexpected PE $magic"}
$sec=$opt+128
$offset=[BitConverter]::ToInt32($b,$sec)
$count=[BitConverter]::ToInt32($b,$sec+4)
$length=[BitConverter]::ToInt32($b,$offset)
if($offset -ne [Math]::Ceiling($r.installer.bytes/8)*8 -or ($offset+$count) -ne $b.Length -or $length -gt $count -or $count-$length -gt 7 -or [BitConverter]::ToUInt16($b,$offset+6) -ne 2){throw 'Invalid PE certificate'}
$cms=New-Object System.Security.Cryptography.Pkcs.SignedCms
$cms.Decode([byte[]]$b[($offset+8)..($offset+$length-1)])
$cms.CheckSignature($true)
if($cms.SignerInfos.Count -ne 1 -or $cms.SignerInfos[0].Certificate.Thumbprint -ne $thumb -or $cms.SignerInfos[0].DigestAlgorithm.Value -ne '2.16.840.1.101.3.4.2.1' -or $cms.ContentInfo.ContentType.Value -ne '1.3.6.1.4.1.311.2.1.4'){throw 'Unexpected CMS signing identity'}
$null=$sha.TransformBlock($b,0,$cs,$b,0)
$null=$sha.TransformBlock($b,$cs+4,$sec-$cs-4,$b,$cs+4)
$null=$sha.TransformBlock($b,$sec+8,$offset-$sec-8,$b,$sec+8)
$null=$sha.TransformFinalBlock([byte[]]@(),0,0)
$d=HexString $sha.Hash
if(!(HexString $cms.ContentInfo.Content).EndsWith("0420$d")){throw 'Wrong PE signature digest'}
$sha=[Security.Cryptography.SHA256]::Create(); $orig=[IO.File]::OpenRead($unsigned); try{$orig.Position=$cs; if($orig.Read($b,$cs,4) -ne 4){throw "checksum read"}}finally{$orig.Dispose()}
[Array]::Clear($b,$sec,8)
for($i=$r.installer.bytes;$i -lt $offset;$i++){if($b[$i] -ne 0){throw 'Nonzero padding'}}
if((HexString $sha.ComputeHash($b,0,$r.installer.bytes)) -ne $expected){throw 'Original PE changed'}
