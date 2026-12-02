@echo off
chcp 65001 >nul
title Yo'lYuk - GitHub'ga yuklash
set "YOLYUK_PUBLISHER=%~f0"

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$raw = Get-Content -LiteralPath $env:YOLYUK_PUBLISHER -Raw -Encoding UTF8; $marker = '#__POWERSHELL_START__'; $position = $raw.LastIndexOf($marker); if ($position -lt 0) { throw 'PowerShell kodi topilmadi.' }; Invoke-Expression $raw.Substring($position + $marker.Length)"
set "YOLYUK_EXIT=%errorlevel%"

if not "%YOLYUK_EXIT%"=="0" (
    echo.
    echo Xatolik yuz berdi. Yuqoridagi xabarni nusxalab yuboring.
    pause
)

exit /b %YOLYUK_EXIT%

#__POWERSHELL_START__
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$TargetGitHubUser = 'alfagemini02-arch'
$DefaultRepository = 'elogistika'
$ProjectDirectory = Split-Path -Parent $env:YOLYUK_PUBLISHER

function Write-Step([string]$Text) {
    Write-Host "`n==> $Text" -ForegroundColor Cyan
}

function Read-WithDefault([string]$Prompt, [string]$DefaultValue) {
    $value = Read-Host "$Prompt [$DefaultValue]"
    if ([string]::IsNullOrWhiteSpace($value)) { return $DefaultValue }
    return $value.Trim()
}

function Get-HttpStatus($ErrorRecord) {
    try { return [int]$ErrorRecord.Exception.Response.StatusCode }
    catch { return 0 }
}

function ConvertTo-PlainText([Security.SecureString]$SecureValue) {
    $pointer = [IntPtr]::Zero
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    }
    finally {
        if ($pointer -ne [IntPtr]::Zero) {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        }
    }
}

function Invoke-GitHubApi {
    param(
        [Parameter(Mandatory=$true)][string]$Method,
        [Parameter(Mandatory=$true)][string]$Uri,
        $Body = $null
    )

    $parameters = @{
        Uri = $Uri
        Method = $Method
        Headers = $script:GitHubHeaders
        ContentType = 'application/json'
    }

    if ($null -ne $Body) {
        $parameters.Body = ($Body | ConvertTo-Json -Depth 30 -Compress)
    }

    return Invoke-RestMethod @parameters
}

function Get-GitBlobSha([byte[]]$Bytes) {
    $header = [Text.Encoding]::UTF8.GetBytes("blob $($Bytes.Length)`0")
    $allBytes = New-Object byte[] ($header.Length + $Bytes.Length)
    [Array]::Copy($header, 0, $allBytes, 0, $header.Length)
    [Array]::Copy($Bytes, 0, $allBytes, $header.Length, $Bytes.Length)

    $sha1 = [Security.Cryptography.SHA1]::Create()
    try {
        $hash = $sha1.ComputeHash($allBytes)
        return (($hash | ForEach-Object { $_.ToString('x2') }) -join '')
    }
    finally {
        $sha1.Dispose()
    }
}

function Get-ProjectFiles([string]$RootDirectory) {
    $ignoredDirectoryPattern = '(^|/)(\.git|node_modules|dist|\.vercel|\.npm-cache|coverage)(/|$)'
    $result = @()

    foreach ($file in (Get-ChildItem -LiteralPath $RootDirectory -File -Recurse -Force)) {
        $relativePath = $file.FullName.Substring($RootDirectory.Length + 1).Replace('\', '/')

        if ($relativePath -match $ignoredDirectoryPattern) { continue }
        if ($relativePath -match '(^|/)\.env($|\.)' -and $relativePath -ne '.env.example') { continue }
        if ($relativePath -match '(\.log|\.tsbuildinfo)$') { continue }
        if ($relativePath -match '(^|/)(Thumbs\.db|\.DS_Store)$') { continue }

        if ($file.Length -gt 50MB) {
            throw "Fayl 50 MB dan katta va avtomatik yuklanmaydi: $relativePath"
        }

        $bytes = [IO.File]::ReadAllBytes($file.FullName)
        $result += [PSCustomObject]@{
            Path = $relativePath
            Bytes = $bytes
            Sha = Get-GitBlobSha $bytes
        }
    }

    return $result
}

function Save-PublisherSettings {
    param(
        [string]$RegistryPath,
        [Security.SecureString]$SecureToken,
        [string]$Owner,
        [string]$Repository,
        [bool]$PrivateRepository
    )

    if (-not (Test-Path -LiteralPath $RegistryPath)) {
        New-Item -Path $RegistryPath -Force | Out-Null
    }

    Set-ItemProperty -LiteralPath $RegistryPath -Name 'Token' -Value ($SecureToken | ConvertFrom-SecureString)
    Set-ItemProperty -LiteralPath $RegistryPath -Name 'Owner' -Value $Owner
    Set-ItemProperty -LiteralPath $RegistryPath -Name 'Repository' -Value $Repository
    Set-ItemProperty -LiteralPath $RegistryPath -Name 'PrivateRepository' -Value ([int]$PrivateRepository)
    Set-ItemProperty -LiteralPath $RegistryPath -Name 'TokenVersion' -Value 2
}

Clear-Host
Write-Host 'Yo''lYuk - GitHub bir bosishda yuklash' -ForegroundColor Green
Write-Host 'Git dasturi kerak emas. Fayllar GitHub API orqali yuboriladi.'

Set-Location -LiteralPath $ProjectDirectory

# Har bir loyiha papkasi uchun alohida, Windows foydalanuvchisiga bog'langan sozlama.
$pathBytes = [Text.Encoding]::UTF8.GetBytes($ProjectDirectory.ToLowerInvariant())
$pathHasher = [Security.Cryptography.SHA256]::Create()
try {
    $pathHashBytes = $pathHasher.ComputeHash($pathBytes)
    $pathHash = (($pathHashBytes | ForEach-Object { $_.ToString('x2') }) -join '').Substring(0, 20)
}
finally {
    $pathHasher.Dispose()
}
$RegistryPath = "HKCU:\Software\YoLYukPublisher\$pathHash"

$SavedSettings = $null
if (Test-Path -LiteralPath $RegistryPath) {
    $SavedSettings = Get-ItemProperty -LiteralPath $RegistryPath
}

$SecureToken = $null
$RepositoryName = $DefaultRepository
$IsPrivate = $false

if ($null -ne $SavedSettings -and
    -not [string]::IsNullOrWhiteSpace([string]$SavedSettings.Token) -and
    [int]$SavedSettings.TokenVersion -eq 2) {
    try {
        $SecureToken = ConvertTo-SecureString ([string]$SavedSettings.Token)
        Write-Host "`nRepository: $TargetGitHubUser/$RepositoryName" -ForegroundColor DarkGray
    }
    catch {
        $SecureToken = $null
    }
}

if ($null -eq $SecureToken) {
    Write-Step 'Birinchi sozlash'
    Write-Host "Kodlar aynan shu repository'ga yuboriladi: https://github.com/$TargetGitHubUser/$RepositoryName" -ForegroundColor Cyan
    Write-Host ''
    Write-Host 'GitHub Personal Access Token kiriting.' -ForegroundColor Yellow
    Write-Host 'Eng oson variant: Tokens classic ichida repo huquqini belgilang.'
    Write-Host 'Fine-grained bo''lsa: elogistika repository va Contents: Read and write kerak.'
    Write-Host 'Token ekranda ko''rinmaydi va loyiha fayllariga yozilmaydi.'
    $SecureToken = Read-Host 'GitHub token' -AsSecureString
    if ($SecureToken.Length -eq 0) { throw 'GitHub token kiritilmadi.' }
}

$PlainToken = ConvertTo-PlainText $SecureToken
$script:GitHubHeaders = @{
    Authorization = "Bearer $PlainToken"
    Accept = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
    'User-Agent' = 'YoLYuk-OneClick-Publisher'
}

try {
    Write-Step 'GitHub hisobi tekshirilmoqda'
    try {
        $AuthenticatedUser = Invoke-GitHubApi -Method Get -Uri 'https://api.github.com/user'
    }
    catch {
        $status = Get-HttpStatus $_
        if ($status -eq 401 -or $status -eq 403) {
            if (Test-Path -LiteralPath $RegistryPath) {
                Remove-ItemProperty -LiteralPath $RegistryPath -Name 'Token' -ErrorAction SilentlyContinue
            }
            throw 'GitHub token qabul qilinmadi yoki huquqi yetarli emas. Faylni qayta ochib yangi token kiriting.'
        }
        throw
    }

    $GitHubUser = [string]$AuthenticatedUser.login
    Write-Host "GitHub hisobi: $GitHubUser"
    if ($GitHubUser -ne $TargetGitHubUser) {
        throw "Kiritilgan token $GitHubUser hisobiga tegishli. $TargetGitHubUser hisobining tokenini kiriting."
    }

    $Repository = $null
    try {
        $Repository = Invoke-GitHubApi -Method Get -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName"
    }
    catch {
        if ((Get-HttpStatus $_) -ne 404) { throw }
    }

    if ($null -eq $Repository) {
        Write-Step 'Yangi repository yaratilmoqda'
        $Repository = Invoke-GitHubApi -Method Post -Uri 'https://api.github.com/user/repos' -Body @{
            name = $RepositoryName
            description = 'Yo''lYuk - O''zbekiston logistika platformasi'
            private = $IsPrivate
            auto_init = $true
        }
        Write-Host 'Repository yaratildi.' -ForegroundColor Green
    }
    else {
        Write-Host 'Repository mavjud. O''zgargan fayllar yangilanadi.' -ForegroundColor DarkGray
    }

    $RepositoryName = [string]$Repository.name
    $RepositoryUrl = [string]$Repository.html_url
    $Branch = [string]$Repository.default_branch
    if ([string]::IsNullOrWhiteSpace($Branch)) { $Branch = 'main' }

    Save-PublisherSettings -RegistryPath $RegistryPath -SecureToken $SecureToken -Owner $GitHubUser -Repository $RepositoryName -PrivateRepository $IsPrivate

    Write-Step 'Lokal fayllar o''qilmoqda'
    $LocalFiles = @(Get-ProjectFiles $ProjectDirectory)
    if ($LocalFiles.Count -eq 0) { throw 'Yuklanadigan fayl topilmadi.' }
    Write-Host "$($LocalFiles.Count) ta fayl topildi."

    # Yangi yoki oldindan yaratilgan bo'sh repository'da hali branch bo'lmasligi mumkin.
    # Bunday holatda GitHub Contents API orqali vaqtinchalik birinchi commit yaratiladi.
    $Reference = $null
    $InitializedEmptyRepository = $false
    for ($attempt = 1; $attempt -le 8; $attempt++) {
        try {
            $Reference = Invoke-GitHubApi -Method Get -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/git/ref/heads/$Branch"
            break
        }
        catch {
            $referenceStatus = Get-HttpStatus $_

            if ($referenceStatus -eq 409 -and -not $InitializedEmptyRepository) {
                Write-Host 'Repository bo''sh. Boshlang''ich branch avtomatik yaratilmoqda...' -ForegroundColor Yellow
                $initialContent = [Convert]::ToBase64String(
                    [Text.Encoding]::UTF8.GetBytes("Yo'lYuk repository initialization.`n")
                )

                try {
                    Invoke-GitHubApi -Method Put -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/contents/.yolyuk-init" -Body @{
                        message = 'Initialize Yo''lYuk repository'
                        content = $initialContent
                    } | Out-Null
                }
                catch {
                    if ((Get-HttpStatus $_) -eq 403) {
                        Remove-ItemProperty -LiteralPath $RegistryPath -Name 'Token' -ErrorAction SilentlyContinue
                        throw 'Token elogistika repository ichiga yozish huquqiga ega emas. GitHub''da Tokens classic orqali yangi token yarating, repo huquqini belgilang va faylni qayta oching.'
                    }
                    throw
                }

                $InitializedEmptyRepository = $true
                Start-Sleep -Seconds 1
                continue
            }

            if ($referenceStatus -ne 404 -or $attempt -eq 8) { throw }
            Start-Sleep -Seconds 1
        }
    }

    $CurrentCommitSha = [string]$Reference.object.sha
    $CurrentCommit = Invoke-GitHubApi -Method Get -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/git/commits/$CurrentCommitSha"
    $BaseTreeSha = [string]$CurrentCommit.tree.sha
    $RemoteTreeResult = Invoke-GitHubApi -Method Get -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/git/trees/$BaseTreeSha`?recursive=1"

    if ($RemoteTreeResult.truncated) {
        throw 'GitHub repository daraxti juda katta va qisqartirib qaytarildi. Xavfsizlik uchun yangilash to''xtatildi.'
    }

    $RemoteFiles = @{}
    foreach ($entry in @($RemoteTreeResult.tree)) {
        if ([string]$entry.type -eq 'blob') {
            $RemoteFiles[[string]$entry.path] = [string]$entry.sha
        }
    }

    $LocalFilesByPath = @{}
    foreach ($file in $LocalFiles) { $LocalFilesByPath[$file.Path] = $file }

    $ChangedFiles = @($LocalFiles | Where-Object {
        -not $RemoteFiles.ContainsKey($_.Path) -or $RemoteFiles[$_.Path] -ne $_.Sha
    })
    # Keep remote-only files by default. A source ZIP may omit files on GitHub.
    $DeletedPaths = @()

    if ($ChangedFiles.Count -eq 0 -and $DeletedPaths.Count -eq 0) {
        Write-Host ''
        Write-Host 'GitHub repository allaqachon yangilangan. O''zgarish topilmadi.' -ForegroundColor Green
        Write-Host "GitHub main commit: $($CurrentCommitSha.Substring(0, 7))" -ForegroundColor Yellow
        Write-Host "Repository: $RepositoryUrl" -ForegroundColor Cyan
        Read-Host 'Oynani yopish uchun Enter bosing' | Out-Null
        return
    }

    Write-Step 'Faqat o''zgargan fayllar GitHub''ga tayyorlanmoqda'
    $TreeChanges = @()
    $counter = 0

    foreach ($file in $ChangedFiles) {
        $counter++
        Write-Host "[$counter/$($ChangedFiles.Count)] $($file.Path)"
        $blob = Invoke-GitHubApi -Method Post -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/git/blobs" -Body @{
            content = [Convert]::ToBase64String($file.Bytes)
            encoding = 'base64'
        }

        $TreeChanges += @{
            path = $file.Path
            mode = '100644'
            type = 'blob'
            sha = [string]$blob.sha
        }
    }

    foreach ($deletedPath in $DeletedPaths) {
        Write-Host "O'chiriladi: $deletedPath" -ForegroundColor DarkGray
        $TreeChanges += @{
            path = [string]$deletedPath
            mode = '100644'
            type = 'blob'
            sha = $null
        }
    }

    $NewTree = Invoke-GitHubApi -Method Post -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/git/trees" -Body @{
        base_tree = $BaseTreeSha
        tree = $TreeChanges
    }

    $CommitMessage = "Update $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
    $NewCommit = Invoke-GitHubApi -Method Post -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/git/commits" -Body @{
        message = $CommitMessage
        tree = [string]$NewTree.sha
        parents = @($CurrentCommitSha)
    }

    Invoke-GitHubApi -Method Patch -Uri "https://api.github.com/repos/$GitHubUser/$RepositoryName/git/refs/heads/$Branch" -Body @{
        sha = [string]$NewCommit.sha
        force = $false
    } | Out-Null

    Write-Host ''
    Write-Host 'TAYYOR!' -ForegroundColor Green
    Write-Host "$($ChangedFiles.Count) ta yangi/o'zgargan fayl yuborildi, $($DeletedPaths.Count) ta o'chirilgan fayl yangilandi."
    Write-Host "Yangi GitHub commit: $(([string]$NewCommit.sha).Substring(0, 7))" -ForegroundColor Yellow
    Write-Host "Repository: $RepositoryUrl" -ForegroundColor Cyan
    Write-Host ''
    Write-Host 'Vercel shu repository''ga ulangan bo''lsa, yangi commit avtomatik deploy boshlaydi.' -ForegroundColor DarkGray
    Write-Host 'Vercel build logidagi Commit raqami yuqoridagi yangi GitHub commit bilan bir xil bo''lishi shart.' -ForegroundColor DarkGray
    Read-Host 'Oynani yopish uchun Enter bosing' | Out-Null
}
finally {
    $PlainToken = $null
    $SecureToken = $null
    $script:GitHubHeaders = $null
}
