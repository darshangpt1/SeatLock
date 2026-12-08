param([ValidateSet('test','experiments','benchmark')][string]$Mode='test')
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
function DC { & docker compose -p seatlock-validation -f compose.yaml -f compose.test.yaml @args; if($LASTEXITCODE -ne 0){throw "Docker command failed: $args"} }
try {
  DC up -d --build --wait api worker
  if($Mode -eq 'test') { DC run --rm -T api npm run lint; DC run --rm -T api npm run test:unit; DC run --rm -T api npm test; DC run --rm -T api npm run build }
  if($Mode -eq 'experiments') { DC run --rm -T api npm run experiments }
  if($Mode -eq 'benchmark') { DC run --rm -T api npm run benchmark; DC --profile load run --rm -T k6 run /scripts/load.k6.js }
} finally { & docker compose -p seatlock-validation -f compose.yaml -f compose.test.yaml --profile load down -v }
