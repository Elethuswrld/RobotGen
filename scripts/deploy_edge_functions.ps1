# Deploy Supabase Edge Functions with supabase CLI
# Usage:
#   $env:SUPABASE_URL = "https://...";
#   $env:SUPABASE_SERVICE_ROLE_KEY = "...";
#   .\scripts\deploy_edge_functions.ps1

Param(
  [string]$FunctionsDir = "supabase/functions",
  [string]$ProjectRef = $env:SUPABASE_PROJECT_REF
)

if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) {
  Write-Error "supabase CLI not found. Install it: https://supabase.com/docs/guides/cli"
  exit 1
}

if (-not $env:SUPABASE_SERVICE_ROLE_KEY) {
  Write-Error "SUPABASE_SERVICE_ROLE_KEY environment variable not set. Provide service role key."
  exit 1
}

# Deploy each function folder found directly under supabase/functions
Get-ChildItem -Path $FunctionsDir -Directory | ForEach-Object {
  $fn = $_.Name
  Write-Host "Deploying function: $fn"
  # supabase functions deploy <name> --project-ref <ref>
  if ($ProjectRef) {
    & supabase functions deploy $fn --project-ref $ProjectRef
  } else {
    & supabase functions deploy $fn
  }
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to deploy function $fn"
    exit $LASTEXITCODE
  }
}

Write-Host "All functions deployed. Remember to set env vars in deployment (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)."
