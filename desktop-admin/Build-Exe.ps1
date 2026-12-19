param(
    [string]$ScriptDir = $PSScriptRoot,
    [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($ScriptDir)) {
    $ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
}
$ScriptDir = $ScriptDir.TrimEnd('\')

if ([string]::IsNullOrWhiteSpace($OutDir)) {
    $OutDir = $ScriptDir
}
$OutDir = $OutDir.TrimEnd('\')
if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$exePath = Join-Path $OutDir 'NostaldernAdmin.exe'
$icoPath = Join-Path $ScriptDir 'nostaldern-admin.ico'
$csFile = Join-Path $OutDir 'NostaldernAdminLauncher.cs'

$windir = [Environment]::GetFolderPath('Windows')
$cscCandidates = @(
    (Join-Path $windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
    (Join-Path $windir 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
)

$cscPath = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $cscPath) {
    Write-Host '[CANH BAO] Khong tim thay .NET Framework csc.exe. He thong se dung Launch-Nostaldern-Admin.vbs.'
    exit 0
}

# Stop running NostaldernAdmin.exe cleanly before recompiling
if (Test-Path $exePath) {
    try {
        Start-Process -FilePath $exePath -ArgumentList '--stop' -WindowStyle Hidden -Wait -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 300
    }
    catch {}
    Get-Process -Name 'NostaldernAdmin' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 200
}

$csCode = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    private const string LocalAdminUrl = "http://localhost:3000/?mode=admin";
    private const string LocalHealthUrl = "http://127.0.0.1:3000/api/health";
    private const string MutexName = "NostaldernAdminStudio_Tray_Mutex_v2";
    private const string QuitEventName = "NostaldernAdminStudio_Quit_Event_v2";

    private static string _exeDir;
    private static string _projectRootDir;
    private static string _dataDir;
    private static string _configPath;
    private static string _logPath;

    private static string _mode = "local"; // "cloud" or "local"
    private static string _cloudUrl = "";
    private static string _githubRepo = ""; // owner/repo
    private static string _githubBranch = "main";
    private static string _githubToken = "";
    private static bool _autoUpdate = true;
    private static string _installedSha = "";

    private static Process _serverProc;
    private static NotifyIcon _trayIcon;
    private static ToolStripMenuItem _modeLabelItem;
    private static ToolStripMenuItem _toggleModeItem;
    private static ToolStripMenuItem _autoUpdateStatusItem;
    private static EventWaitHandle _quitEvent;
    private static volatile bool _exiting;

    [STAThread]
    private static void Main(string[] args)
    {
        try
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            _dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "NostaldernAdminStudio"
            );
            Directory.CreateDirectory(_dataDir);
            _configPath = Path.Combine(_dataDir, "config.txt");
            _logPath = Path.Combine(_dataDir, "admin-server.log");
            string detectedRoot = DetectProjectRoot(_exeDir);

            LoadConfig();
            if (!string.IsNullOrEmpty(detectedRoot))
            {
                _projectRootDir = detectedRoot;
            }
            else if (!string.IsNullOrEmpty(_projectRootDir) &&
                     !File.Exists(Path.Combine(_projectRootDir, "package.json")))
            {
                _projectRootDir = "";
            }

            bool trayOnly = false;
            bool stopMode = false;
            bool openConfig = false;
            bool openUpdaterConfig = false;
            bool forceUpdateCheck = false;
            string argSetUrl = null;
            string argSetRepo = null;
            string argMode = null;

            if (args != null)
            {
                foreach (string a in args)
                {
                    if (string.Equals(a, "--tray", StringComparison.OrdinalIgnoreCase)) trayOnly = true;
                    else if (string.Equals(a, "--stop", StringComparison.OrdinalIgnoreCase)) stopMode = true;
                    else if (string.Equals(a, "--config", StringComparison.OrdinalIgnoreCase)) openConfig = true;
                    else if (string.Equals(a, "--config-updater", StringComparison.OrdinalIgnoreCase)) openUpdaterConfig = true;
                    else if (string.Equals(a, "--check-update", StringComparison.OrdinalIgnoreCase)) forceUpdateCheck = true;
                    else if (a.StartsWith("--set-url=", StringComparison.OrdinalIgnoreCase))
                    {
                        argSetUrl = a.Substring("--set-url=".Length).Trim();
                    }
                    else if (a.StartsWith("--set-repo=", StringComparison.OrdinalIgnoreCase))
                    {
                        argSetRepo = a.Substring("--set-repo=".Length).Trim();
                    }
                    else if (a.StartsWith("--mode=", StringComparison.OrdinalIgnoreCase))
                    {
                        argMode = a.Substring("--mode=".Length).Trim().ToLowerInvariant();
                    }
                }
            }

            if (stopMode)
            {
                SignalTrayExit();
                StopPort3000Server();
                return;
            }

            bool configChanged = false;
            if (!string.IsNullOrEmpty(argSetUrl))
            {
                string cleaned = NormalizeBaseUrl(argSetUrl);
                if (!string.IsNullOrEmpty(cleaned))
                {
                    _cloudUrl = cleaned;
                    _mode = "cloud";
                    configChanged = true;
                }
            }
            if (!string.IsNullOrEmpty(argSetRepo))
            {
                string cleanedRepo = NormalizeGitHubRepo(argSetRepo);
                if (!string.IsNullOrEmpty(cleanedRepo))
                {
                    _githubRepo = cleanedRepo;
                    _autoUpdate = true;
                    configChanged = true;
                }
            }
            if (argMode == "cloud" || argMode == "local")
            {
                _mode = argMode;
                configChanged = true;
            }
            if (configChanged)
            {
                SaveConfig();
            }

            if (openConfig)
            {
                if (PromptCloudUrlDialog())
                {
                    SaveConfig();
                }
                return;
            }

            if (openUpdaterConfig)
            {
                PromptAutoUpdateConfigDialog();
                return;
            }

            // If no local project exists, default cleanly to Cloud Mode
            if (string.IsNullOrEmpty(_projectRootDir) && _mode != "cloud")
            {
                _mode = "cloud";
                SaveConfig();
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    if (forceUpdateCheck && !string.IsNullOrEmpty(_projectRootDir))
                    {
                        RunGameStyleAutoUpdater(true);
                    }
                    if (!trayOnly)
                    {
                        OpenCurrentAdmin();
                    }
                    return;
                }

                // Game-Style Auto-Updater runs BEFORE launching local server when enabled
                if (!trayOnly && _mode == "local" && !string.IsNullOrEmpty(_projectRootDir) &&
                    (_autoUpdate || forceUpdateCheck) && !string.IsNullOrEmpty(_githubRepo))
                {
                    RunGameStyleAutoUpdater(forceUpdateCheck);
                }

                RunTrayHost(!trayOnly);
                GC.KeepAlive(mutex);
            }
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "Loi khi mo Nostaldern Admin Studio:\n" + ex.Message,
                "Nostaldern Admin Studio",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
        }
    }

    private static string DetectProjectRoot(string baseDir)
    {
        try
        {
            DirectoryInfo parent = Directory.GetParent(baseDir);
            if (parent != null && File.Exists(Path.Combine(parent.FullName, "package.json")))
            {
                return parent.FullName;
            }
            if (File.Exists(Path.Combine(baseDir, "package.json")))
            {
                return baseDir;
            }
        }
        catch { }
        return "";
    }

    private static string NormalizeBaseUrl(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "";
        string trimmed = raw.Trim();
        if (!trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            trimmed = "https://" + trimmed;
        }
        try
        {
            Uri uri = new Uri(trimmed);
            string baseUri = uri.GetLeftPart(UriPartial.Authority);
            return baseUri.TrimEnd('/');
        }
        catch
        {
            return "";
        }
    }

    private static string NormalizeGitHubRepo(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "";
        string s = raw.Trim();
        s = Regex.Replace(s, @"^https?://(www\.)?github\.com/", "", RegexOptions.IgnoreCase);
        s = s.Trim('/');
        if (s.EndsWith(".git", StringComparison.OrdinalIgnoreCase))
        {
            s = s.Substring(0, s.Length - 4);
        }
        string[] parts = s.Split('/');
        if (parts.Length < 2) return "";
        string owner = parts[0].Trim();
        string repo = parts[1].Trim();
        if (!Regex.IsMatch(owner, @"^[A-Za-z0-9_.\-]+$") || !Regex.IsMatch(repo, @"^[A-Za-z0-9_.\-]+$"))
        {
            return "";
        }
        return owner + "/" + repo;
    }

    private static string BuildCloudAdminUrl()
    {
        if (string.IsNullOrEmpty(_cloudUrl)) return "";
        return _cloudUrl.TrimEnd('/') + "/?mode=admin";
    }

    private static void LoadConfig()
    {
        try
        {
            if (!File.Exists(_configPath)) return;
            foreach (string line in File.ReadAllLines(_configPath))
            {
                if (string.IsNullOrWhiteSpace(line) || line.StartsWith("#")) continue;
                int idx = line.IndexOf('=');
                if (idx <= 0) continue;
                string key = line.Substring(0, idx).Trim().ToUpperInvariant();
                string val = line.Substring(idx + 1).Trim();
                if (key == "MODE" && (val == "cloud" || val == "local")) _mode = val;
                if (key == "PROJECT_ROOT" && !string.IsNullOrEmpty(val) && Directory.Exists(val)) _projectRootDir = val;
                if (key == "CLOUD_URL") _cloudUrl = NormalizeBaseUrl(val);
                if (key == "GITHUB_REPO") _githubRepo = NormalizeGitHubRepo(val);
                if (key == "GITHUB_BRANCH" && !string.IsNullOrEmpty(val)) _githubBranch = val;
                if (key == "GITHUB_TOKEN") _githubToken = val;
                if (key == "AUTO_UPDATE") _autoUpdate = (val == "1" || val.Equals("true", StringComparison.OrdinalIgnoreCase));
                if (key == "INSTALLED_SHA") _installedSha = val;
            }
        }
        catch { }
    }

    private static void SaveConfig()
    {
        try
        {
            string content =
                "# Nostaldern Admin Studio Windows Config\r\n" +
                "MODE=" + _mode + "\r\n" +
                "PROJECT_ROOT=" + (_projectRootDir ?? "") + "\r\n" +
                "CLOUD_URL=" + _cloudUrl + "\r\n" +
                "GITHUB_REPO=" + _githubRepo + "\r\n" +
                "GITHUB_BRANCH=" + (string.IsNullOrEmpty(_githubBranch) ? "main" : _githubBranch) + "\r\n" +
                "GITHUB_TOKEN=" + _githubToken + "\r\n" +
                "AUTO_UPDATE=" + (_autoUpdate ? "1" : "0") + "\r\n" +
                "INSTALLED_SHA=" + _installedSha + "\r\n";
            File.WriteAllText(_configPath, content);
        }
        catch { }
    }

    private static bool PromptCloudUrlDialog()
    {
        Form form = new Form();
        form.Text = "Cai dat link Web Online - Nostaldern";
        form.Width = 520;
        form.Height = 205;
        form.FormBorderStyle = FormBorderStyle.FixedDialog;
        form.StartPosition = FormStartPosition.CenterScreen;
        form.MaximizeBox = false;
        form.MinimizeBox = false;
        form.TopMost = true;

        Label lbl = new Label();
        lbl.Left = 16;
        lbl.Top = 16;
        lbl.Width = 472;
        lbl.Height = 40;
        lbl.Text = "Dan link web Render online cua ban (vi du: https://nostaldern-studio.onrender.com).\nSau khi luu, App Windows se mo thang ban web moi nhat, khong can tai ZIP nua.";

        TextBox txt = new TextBox();
        txt.Left = 16;
        txt.Top = 66;
        txt.Width = 472;
        txt.Text = string.IsNullOrEmpty(_cloudUrl) ? "https://" : _cloudUrl;

        Button btnOk = new Button();
        btnOk.Text = "Luu & Dung Cloud";
        btnOk.Left = 280;
        btnOk.Top = 112;
        btnOk.Width = 124;
        btnOk.Height = 32;
        btnOk.DialogResult = DialogResult.OK;

        Button btnCancel = new Button();
        btnCancel.Text = "Huy";
        btnCancel.Left = 412;
        btnCancel.Top = 112;
        btnCancel.Width = 76;
        btnCancel.Height = 32;
        btnCancel.DialogResult = DialogResult.Cancel;

        form.Controls.Add(lbl);
        form.Controls.Add(txt);
        form.Controls.Add(btnOk);
        form.Controls.Add(btnCancel);
        form.AcceptButton = btnOk;
        form.CancelButton = btnCancel;

        DialogResult res = form.ShowDialog();
        if (res != DialogResult.OK) return false;

        string normalized = NormalizeBaseUrl(txt.Text);
        if (string.IsNullOrEmpty(normalized))
        {
            MessageBox.Show(
                "Link web khong hop le. Hay nhap dung dang https://ten-web.onrender.com",
                "Nostaldern Admin Studio",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning
            );
            return false;
        }

        _cloudUrl = normalized;
        _mode = "cloud";
        SaveConfig();
        UpdateTrayLabels();
        return true;
    }

    private static bool PromptAutoUpdateConfigDialog()
    {
        Form form = new Form();
        form.Text = "Cai dat Game-Style Auto-Updater (GitHub)";
        form.Width = 540;
        form.Height = 310;
        form.FormBorderStyle = FormBorderStyle.FixedDialog;
        form.StartPosition = FormStartPosition.CenterScreen;
        form.MaximizeBox = false;
        form.MinimizeBox = false;
        form.TopMost = true;

        Label intro = new Label();
        intro.Left = 16;
        intro.Top = 14;
        intro.Width = 492;
        intro.Height = 36;
        intro.Text = "Giong co che Launcher Game: moi khi mo App, may tu kiem tra GitHub, tai ban cap nhat,\ngiu nguyen khoa API (.env) va node_modules (khong can cai Git).";

        Label lblRepo = new Label();
        lblRepo.Left = 16;
        lblRepo.Top = 58;
        lblRepo.Width = 492;
        lblRepo.Text = "Link hoac ten kho GitHub (VD: ten-cua-ban/nostaldern-studio):";

        TextBox txtRepo = new TextBox();
        txtRepo.Left = 16;
        txtRepo.Top = 78;
        txtRepo.Width = 350;
        txtRepo.Text = _githubRepo;

        Label lblBranch = new Label();
        lblBranch.Left = 378;
        lblBranch.Top = 58;
        lblBranch.Width = 130;
        lblBranch.Text = "Nhanh (Branch):";

        TextBox txtBranch = new TextBox();
        txtBranch.Left = 378;
        txtBranch.Top = 78;
        txtBranch.Width = 130;
        txtBranch.Text = string.IsNullOrEmpty(_githubBranch) ? "main" : _githubBranch;

        Label lblToken = new Label();
        lblToken.Left = 16;
        lblToken.Top = 116;
        lblToken.Width = 492;
        lblToken.Text = "GitHub Token (de trong neu kho Public; dan Personal Access Token neu kho Private):";

        TextBox txtToken = new TextBox();
        txtToken.Left = 16;
        txtToken.Top = 136;
        txtToken.Width = 492;
        txtToken.UseSystemPasswordChar = true;
        txtToken.Text = _githubToken;

        CheckBox chkAuto = new CheckBox();
        chkAuto.Left = 16;
        chkAuto.Top = 176;
        chkAuto.Width = 492;
        chkAuto.Checked = _autoUpdate;
        chkAuto.Text = "Tu dong kiem tra & tai ban cap nhat moi khi mo App (kieu Launcher Game)";

        Label lblSha = new Label();
        lblSha.Left = 16;
        lblSha.Top = 204;
        lblSha.Width = 492;
        lblSha.ForeColor = Color.DimGray;
        lblSha.Text = "Phien ban dang cai: " + (string.IsNullOrEmpty(_installedSha) ? "Chua dong bo tu GitHub" : _installedSha.Substring(0, Math.Min(7, _installedSha.Length)));

        Button btnOk = new Button();
        btnOk.Text = "Luu cau hinh";
        btnOk.Left = 310;
        btnOk.Top = 232;
        btnOk.Width = 112;
        btnOk.Height = 30;
        btnOk.DialogResult = DialogResult.OK;

        Button btnCancel = new Button();
        btnCancel.Text = "Huy";
        btnCancel.Left = 430;
        btnCancel.Top = 232;
        btnCancel.Width = 78;
        btnCancel.Height = 30;
        btnCancel.DialogResult = DialogResult.Cancel;

        form.Controls.Add(intro);
        form.Controls.Add(lblRepo);
        form.Controls.Add(txtRepo);
        form.Controls.Add(lblBranch);
        form.Controls.Add(txtBranch);
        form.Controls.Add(lblToken);
        form.Controls.Add(txtToken);
        form.Controls.Add(chkAuto);
        form.Controls.Add(lblSha);
        form.Controls.Add(btnOk);
        form.Controls.Add(btnCancel);
        form.AcceptButton = btnOk;
        form.CancelButton = btnCancel;

        if (form.ShowDialog() != DialogResult.OK) return false;

        string cleanRepo = NormalizeGitHubRepo(txtRepo.Text);
        if (!string.IsNullOrWhiteSpace(txtRepo.Text) && string.IsNullOrEmpty(cleanRepo))
        {
            MessageBox.Show(
                "Ten kho GitHub khong hop le. Hay nhap dang owner/repo (VD: nguyenvanthat/nostaldern).",
                "Nostaldern Launcher",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning
            );
            return false;
        }

        _githubRepo = cleanRepo;
        _githubBranch = string.IsNullOrWhiteSpace(txtBranch.Text) ? "main" : txtBranch.Text.Trim();
        _githubToken = txtToken.Text.Trim();
        _autoUpdate = chkAuto.Checked;
        SaveConfig();
        UpdateTrayLabels();
        return true;
    }

    private static bool RunGameStyleAutoUpdater(bool manualTrigger)
    {
        if (string.IsNullOrEmpty(_projectRootDir))
        {
            if (manualTrigger)
            {
                MessageBox.Show(
                    "Ban dang dung che do Cloud Online (tu dong cap nhat tu dong tren may chu Render roi).",
                    "Nostaldern Launcher",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
            }
            return false;
        }

        if (string.IsNullOrEmpty(_githubRepo))
        {
            if (manualTrigger)
            {
                if (!PromptAutoUpdateConfigDialog() || string.IsNullOrEmpty(_githubRepo)) return false;
            }
            else
            {
                return false;
            }
        }

        bool updatedSomething = false;
        int cancelled = 0;

        Form form = new Form();
        form.Text = "Nostaldern Studio Launcher";
        form.Width = 516;
        form.Height = 252;
        form.FormBorderStyle = FormBorderStyle.FixedDialog;
        form.StartPosition = FormStartPosition.CenterScreen;
        form.MaximizeBox = false;
        form.MinimizeBox = false;
        form.BackColor = Color.FromArgb(14, 14, 18);
        form.ForeColor = Color.FromArgb(245, 244, 240);
        form.TopMost = true;

        Panel accentTopBar = new Panel();
        accentTopBar.Left = 0;
        accentTopBar.Top = 0;
        accentTopBar.Width = 516;
        accentTopBar.Height = 4;
        accentTopBar.BackColor = Color.FromArgb(242, 183, 5);

        PictureBox logoBox = new PictureBox();
        logoBox.Left = 22;
        logoBox.Top = 22;
        logoBox.Width = 42;
        logoBox.Height = 42;
        logoBox.SizeMode = PictureBoxSizeMode.Zoom;
        try
        {
            logoBox.Image = LoadTrayIcon().ToBitmap();
        }
        catch { }

        Label lblKicker = new Label();
        lblKicker.Left = 74;
        lblKicker.Top = 20;
        lblKicker.Width = 408;
        lblKicker.Height = 16;
        lblKicker.Font = new Font("Consolas", 8, FontStyle.Bold);
        lblKicker.ForeColor = Color.FromArgb(242, 183, 5);
        lblKicker.Text = "DARKROOM DESKTOP LAUNCHER // AUTO-UPDATER";

        Label lblTitle = new Label();
        lblTitle.Left = 74;
        lblTitle.Top = 37;
        lblTitle.Width = 408;
        lblTitle.Height = 28;
        lblTitle.Font = new Font("Segoe UI", 13, FontStyle.Bold);
        lblTitle.ForeColor = Color.FromArgb(245, 244, 240);
        lblTitle.Text = "NOSTALDERN STUDIO";

        string installedShort = string.IsNullOrEmpty(_installedSha)
            ? "chua dong bo"
            : _installedSha.Substring(0, Math.Min(7, _installedSha.Length));

        Label lblMeta = new Label();
        lblMeta.Left = 22;
        lblMeta.Top = 76;
        lblMeta.Width = 460;
        lblMeta.Height = 18;
        lblMeta.Font = new Font("Consolas", 8, FontStyle.Regular);
        lblMeta.ForeColor = Color.FromArgb(145, 144, 138);
        lblMeta.Text = "Kho: " + _githubRepo + " (" + (string.IsNullOrEmpty(_githubBranch) ? "main" : _githubBranch) + ")  |  Ban hien tai: " + installedShort;

        Label lblStatus = new Label();
        lblStatus.Left = 22;
        lblStatus.Top = 102;
        lblStatus.Width = 398;
        lblStatus.Height = 20;
        lblStatus.Font = new Font("Segoe UI", 9, FontStyle.Regular);
        lblStatus.ForeColor = Color.FromArgb(228, 226, 220);
        lblStatus.Text = "Dang kiem tra ban cap nhat moi tu GitHub...";

        Label lblPct = new Label();
        lblPct.Left = 424;
        lblPct.Top = 102;
        lblPct.Width = 58;
        lblPct.Height = 20;
        lblPct.Font = new Font("Consolas", 9, FontStyle.Bold);
        lblPct.ForeColor = Color.FromArgb(242, 183, 5);
        lblPct.TextAlign = ContentAlignment.MiddleRight;
        lblPct.Text = "...";

        Panel progTrack = new Panel();
        progTrack.Left = 22;
        progTrack.Top = 128;
        progTrack.Width = 460;
        progTrack.Height = 12;
        progTrack.BackColor = Color.FromArgb(31, 31, 38);

        Panel progFill = new Panel();
        progFill.Left = 0;
        progFill.Top = 0;
        progFill.Width = 96;
        progFill.Height = 12;
        progFill.BackColor = Color.FromArgb(242, 183, 5);
        progTrack.Controls.Add(progFill);

        bool isMarquee = true;
        int marqueePos = 0;
        System.Windows.Forms.Timer pulseTimer = new System.Windows.Forms.Timer();
        pulseTimer.Interval = 30;
        pulseTimer.Tick += delegate
        {
            if (!isMarquee || form.IsDisposed) return;
            marqueePos = (marqueePos + 10) % (progTrack.Width + 96);
            progFill.Left = marqueePos - 96;
            progFill.Width = 96;
        };
        pulseTimer.Start();

        Label lblSub = new Label();
        lblSub.Left = 22;
        lblSub.Top = 158;
        lblSub.Width = 316;
        lblSub.Height = 32;
        lblSub.Font = new Font("Segoe UI", 8, FontStyle.Regular);
        lblSub.ForeColor = Color.FromArgb(145, 144, 138);
        lblSub.Text = "Tu dong giu nguyen file khoa API (.env) va node_modules.\nKhong can cai Git hay tai file ZIP thu cong.";

        Button btnSkip = new Button();
        btnSkip.Text = "Vao Studio ngay";
        btnSkip.Left = 352;
        btnSkip.Top = 158;
        btnSkip.Width = 130;
        btnSkip.Height = 32;
        btnSkip.FlatStyle = FlatStyle.Flat;
        btnSkip.BackColor = Color.FromArgb(28, 28, 35);
        btnSkip.ForeColor = Color.FromArgb(245, 244, 240);
        btnSkip.FlatAppearance.BorderColor = Color.FromArgb(72, 72, 86);
        btnSkip.FlatAppearance.BorderSize = 1;
        btnSkip.Click += delegate
        {
            Interlocked.Exchange(ref cancelled, 1);
            form.Close();
        };

        form.FormClosed += delegate
        {
            try
            {
                pulseTimer.Stop();
                pulseTimer.Dispose();
            }
            catch { }
        };

        form.Controls.Add(accentTopBar);
        form.Controls.Add(logoBox);
        form.Controls.Add(lblKicker);
        form.Controls.Add(lblTitle);
        form.Controls.Add(lblMeta);
        form.Controls.Add(lblStatus);
        form.Controls.Add(lblPct);
        form.Controls.Add(progTrack);
        form.Controls.Add(lblSub);
        form.Controls.Add(btnSkip);

        Action<string, int> setProgress = delegate(string msg, int pct)
        {
            try
            {
                if (form.IsDisposed || !form.IsHandleCreated) return;
                form.BeginInvoke(new Action(delegate
                {
                    lblStatus.Text = msg;
                    if (pct < 0)
                    {
                        isMarquee = true;
                        lblPct.Text = "...";
                    }
                    else
                    {
                        isMarquee = false;
                        int clamped = Math.Max(0, Math.Min(100, pct));
                        progFill.Left = 0;
                        progFill.Width = (int)Math.Round(progTrack.Width * (clamped / 100.0));
                        lblPct.Text = clamped + "%";
                    }
                }));
            }
            catch { }
        };

        Action closeForm = delegate
        {
            try
            {
                if (!form.IsDisposed && form.IsHandleCreated)
                {
                    form.BeginInvoke(new Action(delegate { form.Close(); }));
                }
            }
            catch { }
        };

        form.Shown += delegate
        {
            Thread worker = new Thread(delegate()
            {
                string tempZip = "";
                string tempExtract = "";
                try
                {
                    // Never overwrite uncommitted local source changes when .git exists
                    string gitHeadSha = "";
                    bool hasDirtyGit = false;
                    if (!string.IsNullOrEmpty(_projectRootDir) &&
                        Directory.Exists(Path.Combine(_projectRootDir, ".git")))
                    {
                        ReadLocalGitState(_projectRootDir, out gitHeadSha, out hasDirtyGit);
                        if (!string.IsNullOrEmpty(gitHeadSha))
                        {
                            _installedSha = gitHeadSha;
                        }
                        if (hasDirtyGit)
                        {
                            setProgress("Co file code moi tren may chua push — bo qua tai ZIP de bao ve code!", 100);
                            Thread.Sleep(manualTrigger ? 1500 : 450);
                            closeForm();
                            return;
                        }
                    }

                    string branch = string.IsNullOrEmpty(_githubBranch) ? "main" : _githubBranch;
                    string latestSha = FetchLatestCommitSha(_githubRepo, branch, _githubToken);
                    if (Interlocked.CompareExchange(ref cancelled, 0, 0) != 0) return;

                    if (string.IsNullOrEmpty(latestSha))
                    {
                        if (manualTrigger)
                        {
                            setProgress("Khong the ket noi GitHub (kiem tra mang hoac Token kho Private).", 0);
                            Thread.Sleep(1800);
                        }
                        closeForm();
                        return;
                    }

                    string shortSha = latestSha.Substring(0, Math.Min(7, latestSha.Length));
                    if (!string.IsNullOrEmpty(_installedSha) &&
                        string.Equals(_installedSha, latestSha, StringComparison.OrdinalIgnoreCase))
                    {
                        setProgress("Ban dang dung phien ban moi nhat (" + shortSha + ")!", 100);
                        Thread.Sleep(manualTrigger ? 900 : 350);
                        closeForm();
                        return;
                    }

                    setProgress("Phat hien ban moi " + shortSha + "! Dang tam dung may chu cuc bo...", 10);
                    StopPort3000Server();
                    if (Interlocked.CompareExchange(ref cancelled, 0, 0) != 0) return;

                    string pkgJsonPath = Path.Combine(_projectRootDir, "package.json");
                    string pkgHashBefore = ComputeFileSha256(pkgJsonPath);

                    string zipUrl = "https://api.github.com/repos/" + _githubRepo + "/zipball/" + Uri.EscapeDataString(branch);
                    string stamp = DateTime.Now.Ticks.ToString();
                    tempZip = Path.Combine(Path.GetTempPath(), "nostaldern_patch_" + stamp + ".zip");
                    tempExtract = Path.Combine(Path.GetTempPath(), "nostaldern_patch_" + stamp);

                    setProgress("Dang tai goi cap nhat " + shortSha + " tu GitHub...", 18);
                    using (WebClient wc = new WebClient())
                    {
                        wc.Headers.Add("User-Agent", "NostaldernLauncher/2.0");
                        if (!string.IsNullOrEmpty(_githubToken))
                        {
                            wc.Headers.Add("Authorization", "Bearer " + _githubToken);
                        }
                        wc.DownloadProgressChanged += delegate(object s, DownloadProgressChangedEventArgs ev)
                        {
                            int mapped = 18 + (int)(ev.ProgressPercentage * 0.47);
                            setProgress("Dang tai goi cap nhat " + shortSha + " (" + ev.ProgressPercentage + "%)...", mapped);
                        };
                        ManualResetEvent doneEv = new ManualResetEvent(false);
                        Exception dlErr = null;
                        wc.DownloadFileCompleted += delegate(object s, System.ComponentModel.AsyncCompletedEventArgs ev)
                        {
                            dlErr = ev.Error;
                            doneEv.Set();
                        };
                        wc.DownloadFileAsync(new Uri(zipUrl), tempZip);
                        while (!doneEv.WaitOne(150))
                        {
                            if (Interlocked.CompareExchange(ref cancelled, 0, 0) != 0)
                            {
                                wc.CancelAsync();
                                return;
                            }
                        }
                        if (dlErr != null) throw dlErr;
                    }

                    if (Interlocked.CompareExchange(ref cancelled, 0, 0) != 0) return;
                    setProgress("Dang giai nen ban cap nhat...", 68);
                    ZipFile.ExtractToDirectory(tempZip, tempExtract);

                    string[] topDirs = Directory.GetDirectories(tempExtract);
                    string sourceRoot = topDirs.Length > 0 ? topDirs[0] : tempExtract;

                    setProgress("Dang ap dung file moi (giu nguyen .env & node_modules)...", 78);
                    CopyDirectoryPreservingSecrets(sourceRoot, _projectRootDir);

                    string pkgHashAfter = ComputeFileSha256(pkgJsonPath);
                    bool needNpmInstall = !string.Equals(pkgHashBefore, pkgHashAfter, StringComparison.OrdinalIgnoreCase) ||
                                          !Directory.Exists(Path.Combine(_projectRootDir, "node_modules"));

                    if (needNpmInstall)
                    {
                        setProgress("Co thu vien moi trong package.json, dang chay npm install...", -1);
                        RunHiddenCommand(_projectRootDir, "npm install --no-audit --no-fund");
                    }

                    _installedSha = latestSha;
                    SaveConfig();
                    updatedSomething = true;

                    setProgress("Cap nhat thanh cong len ban " + shortSha + "! Dang mo Studio...", 100);
                    Thread.Sleep(700);
                    closeForm();
                }
                catch (Exception ex)
                {
                    if (manualTrigger && Interlocked.CompareExchange(ref cancelled, 0, 0) == 0)
                    {
                        setProgress("Loi cap nhat: " + ex.Message, 0);
                        Thread.Sleep(2200);
                    }
                    closeForm();
                }
                finally
                {
                    try { if (!string.IsNullOrEmpty(tempZip) && File.Exists(tempZip)) File.Delete(tempZip); } catch { }
                    try { if (!string.IsNullOrEmpty(tempExtract) && Directory.Exists(tempExtract)) Directory.Delete(tempExtract, true); } catch { }
                }
            });
            worker.IsBackground = true;
            worker.Start();
        };

        form.ShowDialog();
        return updatedSomething;
    }

    private static string FetchLatestCommitSha(string repo, string branch, string token)
    {
        try
        {
            string apiUrl = "https://api.github.com/repos/" + repo + "/commits/" + Uri.EscapeDataString(branch);
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(apiUrl);
            req.Method = "GET";
            req.UserAgent = "NostaldernLauncher/2.0";
            req.Accept = "application/vnd.github+json";
            req.Timeout = 7000;
            req.ReadWriteTimeout = 7000;
            if (!string.IsNullOrEmpty(token))
            {
                req.Headers.Add("Authorization", "Bearer " + token);
            }
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            using (StreamReader sr = new StreamReader(res.GetResponseStream()))
            {
                string json = sr.ReadToEnd();
                Match m = Regex.Match(json, "\"sha\"\\s*:\\s*\"([a-fA-F0-9]{40})\"");
                if (m.Success) return m.Groups[1].Value;
            }
        }
        catch { }
        return "";
    }

    private static void CopyDirectoryPreservingSecrets(string srcRoot, string dstRoot)
    {
        HashSet<string> protectedTopDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "node_modules", ".git", "dist"
        };
        HashSet<string> protectedFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".env", ".env.local", ".env.production", ".dev.vars", "NostaldernAdmin.exe"
        };

        foreach (string dirPath in Directory.GetDirectories(srcRoot, "*", SearchOption.AllDirectories))
        {
            string rel = dirPath.Substring(srcRoot.Length).TrimStart('\\', '/');
            string top = rel.Split('\\', '/')[0];
            if (protectedTopDirs.Contains(top)) continue;
            Directory.CreateDirectory(Path.Combine(dstRoot, rel));
        }

        foreach (string filePath in Directory.GetFiles(srcRoot, "*", SearchOption.AllDirectories))
        {
            string rel = filePath.Substring(srcRoot.Length).TrimStart('\\', '/');
            string top = rel.Split('\\', '/')[0];
            if (protectedTopDirs.Contains(top)) continue;

            string fileName = Path.GetFileName(filePath);
            if (protectedFiles.Contains(fileName)) continue;

            string targetPath = Path.Combine(dstRoot, rel);
            string targetDir = Path.GetDirectoryName(targetPath);
            if (!string.IsNullOrEmpty(targetDir)) Directory.CreateDirectory(targetDir);

            try
            {
                File.Copy(filePath, targetPath, true);
            }
            catch
            {
                // Skip locked running binary safely
            }
        }
    }

    private static string ComputeFileSha256(string path)
    {
        try
        {
            if (!File.Exists(path)) return "";
            using (SHA256 sha = SHA256.Create())
            using (FileStream fs = File.OpenRead(path))
            {
                byte[] hash = sha.ComputeHash(fs);
                return BitConverter.ToString(hash).Replace("-", "");
            }
        }
        catch
        {
            return "";
        }
    }

    private static void ReadLocalGitState(string workingDir, out string headSha, out bool hasDirtyFiles)
    {
        headSha = "";
        hasDirtyFiles = false;
        try
        {
            ProcessStartInfo psiHead = new ProcessStartInfo("git", "rev-parse HEAD");
            psiHead.WorkingDirectory = workingDir;
            psiHead.CreateNoWindow = true;
            psiHead.UseShellExecute = false;
            psiHead.RedirectStandardOutput = true;
            using (Process p = Process.Start(psiHead))
            {
                if (p != null)
                {
                    string outStr = p.StandardOutput.ReadToEnd().Trim();
                    p.WaitForExit(4000);
                    if (p.ExitCode == 0 && outStr.Length >= 7) headSha = outStr;
                }
            }

            ProcessStartInfo psiStatus = new ProcessStartInfo("git", "status --porcelain");
            psiStatus.WorkingDirectory = workingDir;
            psiStatus.CreateNoWindow = true;
            psiStatus.UseShellExecute = false;
            psiStatus.RedirectStandardOutput = true;
            using (Process p2 = Process.Start(psiStatus))
            {
                if (p2 != null)
                {
                    string statusOut = p2.StandardOutput.ReadToEnd().Trim();
                    p2.WaitForExit(4000);
                    if (p2.ExitCode == 0 && !string.IsNullOrEmpty(statusOut)) hasDirtyFiles = true;
                }
            }
        }
        catch { }
    }

    private static void RunHiddenCommand(string workingDir, string command)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c " + command);
            psi.WorkingDirectory = workingDir;
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process p = Process.Start(psi);
            if (p != null) p.WaitForExit(300000);
        }
        catch { }
    }

    private static void OpenCurrentAdmin()
    {
        LoadConfig();
        if (_mode == "cloud")
        {
            if (string.IsNullOrEmpty(_cloudUrl))
            {
                if (!PromptCloudUrlDialog()) return;
            }
            OpenAppWindow(BuildCloudAdminUrl());
            return;
        }

        if (EnsureLocalServerRunning(true))
        {
            OpenAppWindow(LocalAdminUrl);
        }
    }

    private static void OpenPublicWeb()
    {
        LoadConfig();
        if (_mode == "cloud" && !string.IsNullOrEmpty(_cloudUrl))
        {
            try { Process.Start(new ProcessStartInfo(_cloudUrl) { UseShellExecute = true }); } catch { }
            return;
        }

        if (EnsureLocalServerRunning(true))
        {
            try { Process.Start(new ProcessStartInfo(LocalAdminUrl + "/?view=home") { UseShellExecute = true }); } catch { }
        }
    }

    private static void UpdateTrayLabels()
    {
        try
        {
            if (_modeLabelItem != null)
            {
                _modeLabelItem.Text = _mode == "cloud"
                    ? ("Che do: Cloud Online" + (string.IsNullOrEmpty(_cloudUrl) ? " (Chua dan link)" : ""))
                    : "Che do: Local (localhost:3000)";
            }
            if (_toggleModeItem != null)
            {
                _toggleModeItem.Text = _mode == "cloud"
                    ? "Chuyen sang che do Local (3000)"
                    : "Chuyen sang che do Cloud Online";
            }
            if (_autoUpdateStatusItem != null)
            {
                _autoUpdateStatusItem.Text = string.IsNullOrEmpty(_githubRepo)
                    ? "Auto-Update Launcher: Chua cai GitHub"
                    : ("Launcher: " + _githubRepo + (_autoUpdate ? " (Tu dong)" : " (Thu cong)"));
            }
            if (_trayIcon != null)
            {
                _trayIcon.Text = _mode == "cloud"
                    ? "Nostaldern Admin Studio (Cloud)"
                    : "Nostaldern Admin Studio (Local 3000)";
            }
        }
        catch { }
    }

    private static void SignalTrayExit()
    {
        try
        {
            EventWaitHandle ev;
            if (EventWaitHandle.TryOpenExisting(QuitEventName, out ev))
            {
                ev.Set();
                ev.Close();
            }
        }
        catch { }
    }

    private static void RunTrayHost(bool openImmediately)
    {
        _quitEvent = new EventWaitHandle(false, EventResetMode.ManualReset, QuitEventName);

        ContextMenuStrip menu = new ContextMenuStrip();

        ToolStripMenuItem openItem = new ToolStripMenuItem("Mo Nostaldern Admin Studio");
        openItem.Font = new Font(openItem.Font, FontStyle.Bold);
        openItem.Click += delegate
        {
            if (_mode == "cloud" && string.IsNullOrEmpty(_cloudUrl))
            {
                if (PromptCloudUrlDialog()) OpenAppWindow(BuildCloudAdminUrl());
                return;
            }
            ThreadPool.QueueUserWorkItem(delegate { OpenCurrentAdmin(); });
        };

        ToolStripMenuItem openPublicItem = new ToolStripMenuItem("Mo trang khach hang cong khai");
        openPublicItem.Click += delegate
        {
            ThreadPool.QueueUserWorkItem(delegate { OpenPublicWeb(); });
        };

        ToolStripMenuItem copyPublicLinkItem = new ToolStripMenuItem("Sao chep link Web Khach");
        copyPublicLinkItem.Click += delegate
        {
            LoadConfig();
            string targetUrl = !string.IsNullOrEmpty(_cloudUrl)
                ? _cloudUrl
                : (LocalAdminUrl + "/?view=home");
            try
            {
                Clipboard.SetText(targetUrl);
                ShowBalloon("Nostaldern Admin Studio", "Da sao chep link Web Khach: " + targetUrl);
            }
            catch
            {
                ShowBalloon("Nostaldern Admin Studio", "Link Web Khach: " + targetUrl);
            }
        };

        _modeLabelItem = new ToolStripMenuItem("Che do: ...");
        _modeLabelItem.Enabled = false;

        _autoUpdateStatusItem = new ToolStripMenuItem("Launcher: ...");
        _autoUpdateStatusItem.Enabled = false;

        ToolStripMenuItem setCloudUrlItem = new ToolStripMenuItem("Cai / Doi link Web Online (Render)...");
        setCloudUrlItem.Click += delegate
        {
            if (PromptCloudUrlDialog())
            {
                ShowBalloon("Nostaldern Admin Studio", "Da luu link Cloud: " + _cloudUrl);
            }
        };

        _toggleModeItem = new ToolStripMenuItem("Chuyen che do Cloud / Local");
        _toggleModeItem.Click += delegate
        {
            if (_mode == "cloud")
            {
                if (string.IsNullOrEmpty(_projectRootDir))
                {
                    MessageBox.Show(
                        "Ban dang cai ban Cloud doc lap (khong can thu muc du an Local).\nHay giu che do Cloud de tu dong cap nhat tu web.",
                        "Nostaldern Admin Studio",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                    return;
                }
                _mode = "local";
                SaveConfig();
                UpdateTrayLabels();
                ShowBalloon("Nostaldern Admin Studio", "Da chuyen sang che do Local (cong 3000).");
            }
            else
            {
                if (string.IsNullOrEmpty(_cloudUrl))
                {
                    if (!PromptCloudUrlDialog()) return;
                }
                else
                {
                    _mode = "cloud";
                    SaveConfig();
                    UpdateTrayLabels();
                }
                StopPort3000Server();
                ShowBalloon("Nostaldern Admin Studio", "Da chuyen sang che do Cloud Online.");
            }
        };

        ToolStripMenuItem checkLauncherUpdateItem = new ToolStripMenuItem("Kiem tra & Cap nhat ngay (Launcher Game)");
        checkLauncherUpdateItem.Click += delegate
        {
            bool didUpdate = RunGameStyleAutoUpdater(true);
            if (didUpdate && _mode == "local")
            {
                ThreadPool.QueueUserWorkItem(delegate
                {
                    if (EnsureLocalServerRunning(true))
                    {
                        OpenAppWindow(LocalAdminUrl);
                    }
                });
            }
        };

        ToolStripMenuItem configLauncherItem = new ToolStripMenuItem("Cai dat Auto-Update tu GitHub (Launcher)...");
        configLauncherItem.Click += delegate
        {
            if (PromptAutoUpdateConfigDialog())
            {
                ShowBalloon("Nostaldern Launcher", "Da luu cau hinh Auto-Update: " + _githubRepo);
            }
        };

        ToolStripMenuItem healthCheckItem = new ToolStripMenuItem("Kiem tra nhanh ket noi (Health Check)");
        healthCheckItem.Click += delegate
        {
            ThreadPool.QueueUserWorkItem(delegate { RunStudioHealthCheck(); });
        };

        ToolStripMenuItem openRenderItem = new ToolStripMenuItem("Mo bang dieu khien Render / GitHub");
        openRenderItem.Click += delegate
        {
            try { Process.Start(new ProcessStartInfo("https://dashboard.render.com") { UseShellExecute = true }); } catch { }
            if (!string.IsNullOrEmpty(_githubRepo))
            {
                try { Process.Start(new ProcessStartInfo("https://github.com/" + _githubRepo) { UseShellExecute = true }); } catch { }
            }
        };

        ToolStripMenuItem restartItem = new ToolStripMenuItem("Khoi dong lai may chu Local (3000)");
        restartItem.Click += delegate
        {
            if (_mode == "cloud")
            {
                WarmUpCloudHealth();
                ShowBalloon("Nostaldern Admin Studio", "Da gui tin hieu danh thuc may chu Cloud.");
                return;
            }
            ThreadPool.QueueUserWorkItem(delegate
            {
                StopPort3000Server();
                Thread.Sleep(400);
                if (EnsureLocalServerRunning(true))
                {
                    ShowBalloon("Nostaldern Admin Studio", "Da khoi dong lai may chu Local tren cong 3000.");
                }
            });
        };

        ToolStripMenuItem folderItem = new ToolStripMenuItem("Mo thu muc cai dat");
        folderItem.Click += delegate
        {
            string target = string.IsNullOrEmpty(_projectRootDir) ? _dataDir : _projectRootDir;
            try { Process.Start("explorer.exe", target); } catch { }
        };

        ToolStripMenuItem logItem = new ToolStripMenuItem("Xem log may chu");
        logItem.Click += delegate
        {
            try
            {
                if (!File.Exists(_logPath)) File.WriteAllText(_logPath, "Chua co log may chu.\r\n");
                Process.Start("notepad.exe", _logPath);
            }
            catch { }
        };

        ToolStripMenuItem exitItem = new ToolStripMenuItem("Thoat han Nostaldern Admin");
        exitItem.Click += delegate { ExitTrayApplication(); };

        menu.Items.Add(openItem);
        menu.Items.Add(openPublicItem);
        menu.Items.Add(copyPublicLinkItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(_modeLabelItem);
        menu.Items.Add(_autoUpdateStatusItem);
        menu.Items.Add(setCloudUrlItem);
        menu.Items.Add(_toggleModeItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(checkLauncherUpdateItem);
        menu.Items.Add(configLauncherItem);
        menu.Items.Add(healthCheckItem);
        menu.Items.Add(openRenderItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(restartItem);
        menu.Items.Add(folderItem);
        menu.Items.Add(logItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(exitItem);

        _trayIcon = new NotifyIcon();
        _trayIcon.ContextMenuStrip = menu;
        _trayIcon.Icon = LoadTrayIcon();
        _trayIcon.Visible = true;
        UpdateTrayLabels();

        _trayIcon.DoubleClick += delegate
        {
            if (_mode == "cloud" && string.IsNullOrEmpty(_cloudUrl))
            {
                if (PromptCloudUrlDialog()) OpenAppWindow(BuildCloudAdminUrl());
                return;
            }
            ThreadPool.QueueUserWorkItem(delegate { OpenCurrentAdmin(); });
        };

        Thread quitWatcher = new Thread(delegate()
        {
            _quitEvent.WaitOne();
            if (!_exiting) ExitTrayApplication();
        });
        quitWatcher.IsBackground = true;
        quitWatcher.Start();

        if (_mode == "cloud")
        {
            if (openImmediately)
            {
                if (string.IsNullOrEmpty(_cloudUrl))
                {
                    if (PromptCloudUrlDialog()) OpenAppWindow(BuildCloudAdminUrl());
                }
                else
                {
                    OpenAppWindow(BuildCloudAdminUrl());
                }
            }
            else
            {
                // Wake up Render Free Tier quietly in background at Windows startup
                ThreadPool.QueueUserWorkItem(delegate { WarmUpCloudHealth(); });
            }
        }
        else
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool ok = EnsureLocalServerRunning(openImmediately);
                if (ok && openImmediately)
                {
                    OpenAppWindow(LocalAdminUrl);
                }
            });
        }

        Application.Run();
    }

    private static void WarmUpCloudHealth()
    {
        if (string.IsNullOrEmpty(_cloudUrl)) return;
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_cloudUrl.TrimEnd('/') + "/api/health");
            req.Method = "GET";
            req.Timeout = 15000;
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            {
                res.Close();
            }
        }
        catch { }
    }

    private static void RunStudioHealthCheck()
    {
        LoadConfig();
        List<string> lines = new List<string>();
        lines.Add("Che do dang chay: " + (_mode == "cloud" ? "Cloud Online" : "Local (localhost:3000)"));

        if (!string.IsNullOrEmpty(_projectRootDir))
        {
            bool hasEnv = File.Exists(Path.Combine(_projectRootDir, ".env"));
            lines.Add("Thu muc du an Local: OK" + (hasEnv ? " (da co file .env)" : " (chua co .env)"));
        }
        else
        {
            lines.Add("Thu muc du an Local: Che do Cloud doc lap");
        }

        if (string.IsNullOrEmpty(_cloudUrl))
        {
            lines.Add("Web Render Online: Chua cai dat link");
        }
        else
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_cloudUrl.TrimEnd('/') + "/api/health");
                req.Method = "GET";
                req.Timeout = 10000;
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                {
                    lines.Add("Web Render Online: KET NOI TOT (" + (int)res.StatusCode + ") - " + _cloudUrl);
                }
            }
            catch (Exception ex)
            {
                lines.Add("Web Render Online: CHUA PHAN HOI (" + ex.Message + ")");
            }
        }

        if (string.IsNullOrEmpty(_githubRepo))
        {
            lines.Add("GitHub Auto-Updater: Chua cai ten kho");
        }
        else
        {
            string branch = string.IsNullOrEmpty(_githubBranch) ? "main" : _githubBranch;
            string sha = FetchLatestCommitSha(_githubRepo, branch, _githubToken);
            if (!string.IsNullOrEmpty(sha))
            {
                string shortLatest = sha.Substring(0, Math.Min(7, sha.Length));
                string shortCur = string.IsNullOrEmpty(_installedSha)
                    ? "chua dong bo"
                    : _installedSha.Substring(0, Math.Min(7, _installedSha.Length));
                string statusText = string.Equals(sha, _installedSha, StringComparison.OrdinalIgnoreCase)
                    ? "Da moi nhat"
                    : "Co ban moi";
                lines.Add("GitHub Auto-Updater: OK (" + _githubRepo + " @ " + shortLatest + " | May: " + shortCur + " - " + statusText + ")");
            }
            else
            {
                lines.Add("GitHub Auto-Updater: KHONG KET NOI DUOC (" + _githubRepo + ")");
            }
        }

        MessageBox.Show(
            string.Join("\r\n", lines.ToArray()),
            "Nostaldern Studio - Kiem tra ket noi",
            MessageBoxButtons.OK,
            MessageBoxIcon.Information
        );
    }

    private static Icon LoadTrayIcon()
    {
        try
        {
            string icoPath = Path.Combine(_exeDir, "nostaldern-admin.ico");
            if (File.Exists(icoPath)) return new Icon(icoPath);
            return Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch
        {
            return SystemIcons.Application;
        }
    }

    private static void ShowBalloon(string title, string text)
    {
        try
        {
            if (_trayIcon != null && _trayIcon.Visible)
            {
                _trayIcon.ShowBalloonTip(2500, title, text, ToolTipIcon.Info);
            }
        }
        catch { }
    }

    private static void ExitTrayApplication()
    {
        if (_exiting) return;
        _exiting = true;

        try
        {
            if (_trayIcon != null)
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
            }
        }
        catch { }

        StopPort3000Server();

        try
        {
            if (_quitEvent != null)
            {
                _quitEvent.Set();
                _quitEvent.Close();
            }
        }
        catch { }

        Application.Exit();
    }

    private static bool EnsureLocalServerRunning(bool showErrorDialog)
    {
        if (IsServerReady(LocalHealthUrl)) return true;

        if (string.IsNullOrEmpty(_projectRootDir))
        {
            if (showErrorDialog)
            {
                MessageBox.Show(
                    "Khong tim thay thu muc du an Local. Hay chon che do Cloud Online (dan link Render) tu icon khay he thong.",
                    "Nostaldern Admin Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
            }
            return false;
        }

        string viteBin = Path.Combine(_projectRootDir, "node_modules", ".bin", "vite.cmd");
        if (!File.Exists(viteBin))
        {
            if (showErrorDialog)
            {
                MessageBox.Show(
                    "Chua cai dat thu vien (node_modules) cho du an tai:\n" + _projectRootDir + "\n\nHay chay desktop-admin\\Install-Nostaldern-Admin.bat hoac chuyen sang che do Cloud Online.",
                    "Nostaldern Admin Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
            }
            return false;
        }

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = "cmd.exe";
        psi.Arguments = "/c npm run admin > \"" + _logPath + "\" 2>&1";
        psi.WorkingDirectory = _projectRootDir;
        psi.CreateNoWindow = true;
        psi.UseShellExecute = false;
        psi.WindowStyle = ProcessWindowStyle.Hidden;

        _serverProc = Process.Start(psi);

        for (int i = 0; i < 60; i++)
        {
            Thread.Sleep(500);
            if (IsServerReady(LocalHealthUrl)) return true;
            if (_serverProc != null && _serverProc.HasExited) break;
        }

        if (showErrorDialog)
        {
            string logTail = ReadLogTail(_logPath);
            string msg = "Khong the khoi dong may chu Local tren cong 3000.\n\nThu muc du an:\n" + _projectRootDir;
            if (!string.IsNullOrEmpty(logTail)) msg += "\n\nChi tiet loi:\n" + logTail;
            MessageBox.Show(msg, "Nostaldern Admin Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        return false;
    }

    private static void StopPort3000Server()
    {
        try
        {
            if (_serverProc != null && !_serverProc.HasExited)
            {
                ProcessStartInfo killTree = new ProcessStartInfo("taskkill.exe", "/PID " + _serverProc.Id + " /T /F");
                killTree.CreateNoWindow = true;
                killTree.UseShellExecute = false;
                Process p = Process.Start(killTree);
                if (p != null) p.WaitForExit(3000);
            }
        }
        catch { }

        try
        {
            ProcessStartInfo ps = new ProcessStartInfo("powershell.exe",
                "-NoProfile -ExecutionPolicy Bypass -Command \"try { (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique) | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue } } catch {}\"");
            ps.CreateNoWindow = true;
            ps.UseShellExecute = false;
            Process p = Process.Start(ps);
            if (p != null) p.WaitForExit(4000);
        }
        catch { }
    }

    private static bool IsServerReady(string url)
    {
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = 1500;
            req.ReadWriteTimeout = 1500;
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            {
                int code = (int)res.StatusCode;
                return code >= 200 && code < 500;
            }
        }
        catch (WebException wex)
        {
            HttpWebResponse res = wex.Response as HttpWebResponse;
            if (res != null)
            {
                int code = (int)res.StatusCode;
                res.Close();
                return code >= 200 && code < 500;
            }
            return false;
        }
        catch
        {
            return false;
        }
    }

    private static string ReadLogTail(string logPath)
    {
        try
        {
            if (!File.Exists(logPath)) return "";
            string[] lines = File.ReadAllLines(logPath);
            int start = Math.Max(0, lines.Length - 8);
            return string.Join("\n", lines, start, lines.Length - start).Trim();
        }
        catch
        {
            return "";
        }
    }

    private static void OpenAppWindow(string url)
    {
        string[] candidates = new string[]
        {
            Environment.ExpandEnvironmentVariables(@"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
            Environment.ExpandEnvironmentVariables(@"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
            Environment.ExpandEnvironmentVariables(@"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
            Environment.ExpandEnvironmentVariables(@"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
            Environment.ExpandEnvironmentVariables(@"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe")
        };

        string browserPath = null;
        foreach (string candidate in candidates)
        {
            if (File.Exists(candidate))
            {
                browserPath = candidate;
                break;
            }
        }

        string profileDir = Path.Combine(_dataDir, "BrowserProfile");

        if (!string.IsNullOrEmpty(browserPath))
        {
            ProcessStartInfo bpsi = new ProcessStartInfo();
            bpsi.FileName = browserPath;
            bpsi.Arguments = "--app=" + url + " --user-data-dir=\"" + profileDir + "\" --window-size=1360,860";
            bpsi.UseShellExecute = true;
            Process.Start(bpsi);
        }
        else
        {
            ProcessStartInfo bpsi = new ProcessStartInfo(url);
            bpsi.UseShellExecute = true;
            Process.Start(bpsi);
        }
    }
}
'@

Set-Content -Path $csFile -Value $csCode -Encoding UTF8

try {
    $cscArgs = @(
        '/nologo',
        '/optimize+',
        '/target:winexe',
        '/r:System.Windows.Forms.dll',
        '/r:System.Drawing.dll',
        '/r:System.IO.Compression.FileSystem.dll',
        "/out:$exePath"
    )
    if (Test-Path $icoPath) {
        $cscArgs += "/win32icon:$icoPath"
    }
    $cscArgs += $csFile

    & $cscPath @cscArgs
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exePath)) {
        Write-Host '[LOI] Bien dich NostaldernAdmin.exe that bai.'
        exit 1
    }

    Write-Host "[OK] Da tao thanh cong app Windows (co Game-Style Auto-Updater): $exePath"
}
finally {
    if (Test-Path $csFile) {
        Remove-Item -Path $csFile -Force -ErrorAction SilentlyContinue
    }
}
