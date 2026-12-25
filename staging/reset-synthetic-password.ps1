param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('admin', 'director', 'viewer')]
  [string]$Account
)

$ErrorActionPreference = 'Stop'
$stagingRef = 'waaztkmnfqwogxwntbbk'
$productionRef = 'krzzosdfqsnanaffrbps'
$accounts = @{
  admin = @{ id = '84fbb020-76bf-4d64-b6b9-a260317ec3fa'; email = 'admin@staging.example.invalid' }
  director = @{ id = '926c7924-b769-45ce-88b0-067cf0207081'; email = 'director@staging.example.invalid' }
  viewer = @{ id = '34f91f6e-0e5a-43f7-8f9f-102b913235bb'; email = 'viewer@staging.example.invalid' }
}

function Confirm-StagingProject {
  if ($stagingRef -eq $productionRef) { throw 'Refusing production target.' }
  $previousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $projectsJson = & npx --no-install supabase projects list --output json 2>$null
    $listStatus = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previousPreference }
  if ($listStatus -ne 0) { throw 'Supabase project listing failed. Authenticate the CLI first.' }
  $projects = $projectsJson | ConvertFrom-Json
  if (@($projects | Where-Object { $_.id -eq $stagingRef -and $_.status -eq 'ACTIVE_HEALTHY' }).Count -ne 1) {
    throw 'The specified healthy staging project was not found in the authenticated project listing.'
  }
}
Confirm-StagingProject

$nativePreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$keysJson = & npx --no-install supabase projects api-keys --project-ref $stagingRef --reveal --output json 2>$null
$keysStatus = $LASTEXITCODE
$ErrorActionPreference = $nativePreference
if ($keysStatus -ne 0) { throw 'Unable to retrieve staging credentials with the authenticated CLI.' }
$keys = $keysJson | ConvertFrom-Json
$service = @($keys | Where-Object { $_.name -eq 'service_role' -and $_.type -eq 'legacy' })
if ($service.Count -ne 1 -or -not $service[0].api_key) { throw 'Staging service role key unavailable.' }
$key = $service[0].api_key
$parts = $key.Split('.')
if ($parts.Count -ne 3) { throw 'Unexpected staging service role key format.' }
$encoded = $parts[1].Replace('-', '+').Replace('_', '/')
$encoded = $encoded.PadRight($encoded.Length + ((4 - $encoded.Length % 4) % 4), '=')
$claims = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded)) | ConvertFrom-Json
if ($claims.ref -ne $stagingRef -or $claims.role -ne 'service_role') { throw 'Service key does not belong to staging.' }

$target = $accounts[$Account]
$base = "https://$stagingRef.supabase.co/auth/v1/admin/users/$($target.id)"
$headers = @{ apikey = $key; Authorization = "Bearer $key" }
try {
  $user = Invoke-RestMethod -Uri $base -Headers $headers -Method Get
  if ($user.id -ne $target.id -or $user.email -ne $target.email) { throw 'Synthetic account identity does not match.' }
  $first = Read-Host "New password for staging $Account (not displayed)" -AsSecureString
  $second = Read-Host 'Confirm password (not displayed)' -AsSecureString
  $password = [System.Net.NetworkCredential]::new('', $first).Password
  $confirmation = [System.Net.NetworkCredential]::new('', $second).Password
  if ($password.Length -lt 8 -or $password -cne $confirmation) { throw 'Passwords must match and contain at least 8 characters.' }
  Confirm-StagingProject
  $body = @{ password = $password } | ConvertTo-Json -Compress
  try {
    Invoke-RestMethod -Uri $base -Method Put -Headers $headers -ContentType 'application/json' -Body $body | Out-Null
  } catch { throw 'Staging password update failed. Check staging Auth settings and CLI permissions.' }
  Write-Output "Password updated for the existing staging $Account account."
} finally {
  $key = $null; $keys = $null; $keysJson = $null; $service = $null
  $headers = $null; $password = $null; $confirmation = $null; $body = $null
  if ($first) { $first.Dispose() }
  if ($second) { $second.Dispose() }
}
