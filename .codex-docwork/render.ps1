$ErrorActionPreference = 'Stop'
$directory = Get-Item -LiteralPath 'D:/Proj/ПЗ 15 и 16 — Smart Restaurant'
$render = (New-Item -ItemType Directory -Force 'D:/Proj/.codex-docwork/render').FullName
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
    foreach ($file in (Get-ChildItem -LiteralPath $directory -Filter '*.docx' | Sort-Object Name)) {
        $pdf = Join-Path $render ($file.BaseName + '.pdf')
        $doc = $word.Documents.Open($file.FullName, $false, $true)
        try {
            $doc.ExportAsFixedFormat($pdf, 17)
            Write-Output $file.Name
        } finally { $doc.Close(0) }
    }
} finally { $word.Quit(0) }
