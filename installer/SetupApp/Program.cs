using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PCDeckSetup
{
    internal sealed class InstallOptions
    {
        public string InstallDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "SideCockpit");
        public bool CreateDesktopShortcut = true;
        public bool CreateStartMenu = true;
        public bool ConfigureFirewall = true;
        public bool EnableAutoStart = true;
        public bool LaunchAfterInstall = true;
        public bool RegisterUninstall = true;
        public bool Silent = false;
    }

    internal static class InstallerEngine
    {
        private const string UninstallRegKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\SideCockpit";

        public static string GetVersionString()
        {
            Version ver = Assembly.GetExecutingAssembly().GetName().Version;
            if (ver == null) return "1.0.0";
            return string.Format("{0}.{1}.{2}", ver.Major, ver.Minor, ver.Build);
        }

        public static void RunInstall(InstallOptions opts, Action<int, string> reportProgress)
        {
            string installDir = opts.InstallDir.Trim().TrimEnd('\\', '/');
            if (string.IsNullOrEmpty(installDir))
            {
                throw new InvalidOperationException("インストール先フォルダを指定してください。");
            }

            reportProgress(5, "実行中の SideCockpit を確認しています...");
            StopRunningServer();

            string tempRoot = Path.Combine(Path.GetTempPath(), "PCDeck-Setup-" + Guid.NewGuid().ToString("N"));
            try
            {
                Directory.CreateDirectory(tempRoot);
                string zipPath = Path.Combine(tempRoot, "payload.zip");
                string extractDir = Path.Combine(tempRoot, "extracted");

                reportProgress(15, "インストーラーパッケージを取り出しています...");
                using (Stream resStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("PCDeckPayload.zip"))
                {
                    if (resStream == null)
                    {
                        throw new InvalidOperationException("埋め込みパッケージ (PCDeckPayload.zip) が見つかりません。");
                    }
                    using (FileStream fs = File.Create(zipPath))
                    {
                        resStream.CopyTo(fs);
                    }
                }

                reportProgress(35, "ファイルを展開しています...");
                Directory.CreateDirectory(extractDir);
                ZipFile.ExtractToDirectory(zipPath, extractDir);

                string sourceRoot = FindExtractedRoot(extractDir);
                if (string.IsNullOrEmpty(sourceRoot))
                {
                    throw new InvalidOperationException("パッケージ内に SideCockpit.exe が見つかりません。");
                }

                reportProgress(55, "インストール先へ配置しています...");
                Directory.CreateDirectory(installDir);
                CopyDirectoryPreservingUserData(sourceRoot, installDir);

                string installedExe = File.Exists(Path.Combine(installDir, "SideCockpit.exe"))
                    ? Path.Combine(installDir, "SideCockpit.exe")
                    : Path.Combine(installDir, "IpadPcServer.exe");

                if (opts.CreateStartMenu || opts.CreateDesktopShortcut)
                {
                    reportProgress(72, "ショートカットを登録しています...");
                    CreateShortcuts(installDir, installedExe, opts);
                }

                if (opts.RegisterUninstall)
                {
                    reportProgress(82, "Windows アプリ情報を登録しています...");
                    RegisterUninstallEntry(installDir, installedExe, GetVersionString());
                }

                if (opts.ConfigureFirewall || opts.EnableAutoStart)
                {
                    reportProgress(90, "通信許可・自動起動を設定しています（UAC確認が出る場合があります）...");
                    RunElevatedPostSteps(installDir, opts);
                }

                reportProgress(100, "インストールが完了しました！");

                if (opts.LaunchAfterInstall && File.Exists(installedExe))
                {
                    LaunchInstalledApp(installDir, installedExe, opts.ConfigureFirewall);
                }
            }
            finally
            {
                try
                {
                    if (Directory.Exists(tempRoot))
                    {
                        Directory.Delete(tempRoot, true);
                    }
                }
                catch
                {
                }
            }
        }

        private static void StopRunningServer()
        {
            string[] names = new[] { "SideCockpit", "IpadPcServer" };
            foreach (string procName in names)
            {
                try
                {
                    Process[] procs = Process.GetProcessesByName(procName);
                    foreach (Process p in procs)
                    {
                        try
                        {
                            p.Kill();
                            p.WaitForExit(3000);
                        }
                        catch
                        {
                        }
                        finally
                        {
                            p.Dispose();
                        }
                    }
                }
                catch
                {
                }
            }
            Thread.Sleep(350);
        }

        private static string FindExtractedRoot(string extractDir)
        {
            if (File.Exists(Path.Combine(extractDir, "SideCockpit.exe")) ||
                File.Exists(Path.Combine(extractDir, "IpadPcServer.exe")))
            {
                return extractDir;
            }
            foreach (string sub in Directory.GetDirectories(extractDir))
            {
                if (File.Exists(Path.Combine(sub, "SideCockpit.exe")) ||
                    File.Exists(Path.Combine(sub, "IpadPcServer.exe")))
                {
                    return sub;
                }
            }
            return null;
        }

        private static void CopyDirectoryPreservingUserData(string sourceDir, string targetDir)
        {
            foreach (string dir in Directory.GetDirectories(sourceDir, "*", SearchOption.AllDirectories))
            {
                string relDir = dir.Substring(sourceDir.Length).TrimStart('\\', '/');
                if (IsUserDataRelPath(relDir)) continue;
                Directory.CreateDirectory(Path.Combine(targetDir, relDir));
            }

            foreach (string file in Directory.GetFiles(sourceDir, "*", SearchOption.AllDirectories))
            {
                string rel = file.Substring(sourceDir.Length).TrimStart('\\', '/');
                if (IsUserDataRelPath(rel)) continue;

                string dest = Path.Combine(targetDir, rel);
                if (string.Equals(rel, "oauth-app.json", StringComparison.OrdinalIgnoreCase) && File.Exists(dest))
                {
                    continue;
                }

                string destParent = Path.GetDirectoryName(dest);
                if (!string.IsNullOrEmpty(destParent) && !Directory.Exists(destParent))
                {
                    Directory.CreateDirectory(destParent);
                }

                for (int attempt = 0; attempt < 4; attempt++)
                {
                    try
                    {
                        File.Copy(file, dest, true);
                        break;
                    }
                    catch
                    {
                        if (attempt == 3) throw;
                        Thread.Sleep(300);
                    }
                }
            }
        }

        private static bool IsUserDataRelPath(string rel)
        {
            return string.Equals(rel, "data", StringComparison.OrdinalIgnoreCase) ||
                   rel.StartsWith("data\\", StringComparison.OrdinalIgnoreCase) ||
                   rel.StartsWith("data/", StringComparison.OrdinalIgnoreCase);
        }

        private static void CreateShortcuts(string installDir, string installedExe, InstallOptions opts)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            dynamic shell = Activator.CreateInstance(shellType);

            if (opts.CreateStartMenu)
            {
                string startMenuDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    "SideCockpit");
                Directory.CreateDirectory(startMenuDir);

                dynamic sc1 = shell.CreateShortcut(Path.Combine(startMenuDir, "SideCockpit.lnk"));
                sc1.TargetPath = installedExe;
                sc1.WorkingDirectory = installDir;
                sc1.IconLocation = installedExe + ",0";
                sc1.Description = "SideCockpit — ゲーミングコックピット HUD";
                sc1.Save();

                string adminBat = File.Exists(Path.Combine(installDir, "start-sidecockpit-admin.bat"))
                    ? Path.Combine(installDir, "start-sidecockpit-admin.bat")
                    : Path.Combine(installDir, "start-pc-deck-admin.bat");
                if (File.Exists(adminBat))
                {
                    dynamic sc2 = shell.CreateShortcut(Path.Combine(startMenuDir, "SideCockpit (管理者・おすすめ).lnk"));
                    sc2.TargetPath = adminBat;
                    sc2.WorkingDirectory = installDir;
                    sc2.IconLocation = installedExe + ",0";
                    sc2.WindowStyle = 7;
                    sc2.Description = "SideCockpit を管理者権限で起動（CPU温度表示・通信自動許可）";
                    sc2.Save();
                }

                string uninstallPs = Path.Combine(installDir, "scripts", "uninstall-pc-deck.ps1");
                if (File.Exists(uninstallPs))
                {
                    dynamic sc3 = shell.CreateShortcut(Path.Combine(startMenuDir, "SideCockpit をアンインストール.lnk"));
                    sc3.TargetPath = "powershell.exe";
                    sc3.Arguments = "-ExecutionPolicy Bypass -File \"" + uninstallPs + "\"";
                    sc3.WorkingDirectory = installDir;
                    sc3.Description = "SideCockpit をアンインストール";
                    sc3.Save();
                }
            }

            if (opts.CreateDesktopShortcut)
            {
                string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                if (!string.IsNullOrEmpty(desktopDir) && Directory.Exists(desktopDir))
                {
                    dynamic dsc = shell.CreateShortcut(Path.Combine(desktopDir, "SideCockpit.lnk"));
                    dsc.TargetPath = installedExe;
                    dsc.WorkingDirectory = installDir;
                    dsc.IconLocation = installedExe + ",0";
                    dsc.Description = "SideCockpit — ゲーミングコックピット HUD";
                    dsc.Save();
                }
            }
        }

        private static void RegisterUninstallEntry(string installDir, string installedExe, string version)
        {
            try
            {
                string uninstallPs = Path.Combine(installDir, "scripts", "uninstall-pc-deck.ps1");
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UninstallRegKey))
                {
                    if (key == null) return;
                    key.SetValue("DisplayName", "SideCockpit — ゲーミングコックピット HUD");
                    key.SetValue("DisplayVersion", version);
                    key.SetValue("Publisher", "SideCockpit");
                    key.SetValue("DisplayIcon", installedExe + ",0");
                    key.SetValue("InstallLocation", installDir);
                    key.SetValue("UninstallString", "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"" + uninstallPs + "\"");
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    key.SetValue("EstimatedSize", 86000, RegistryValueKind.DWord);
                }
            }
            catch
            {
            }
        }

        private static bool IsAdministrator()
        {
            try
            {
                using (WindowsIdentity id = WindowsIdentity.GetCurrent())
                {
                    return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch
            {
                return false;
            }
        }

        private static void RunElevatedPostSteps(string installDir, InstallOptions opts)
        {
            string setupFw = Path.Combine(installDir, "scripts", "setup-firewall.ps1");
            string installAuto = Path.Combine(installDir, "scripts", "install-startup-admin.ps1");
            List<string> cmds = new List<string>();

            if (opts.ConfigureFirewall && File.Exists(setupFw))
            {
                cmds.Add("& '" + setupFw.Replace("'", "''") + "'");
            }
            if (opts.EnableAutoStart && File.Exists(installAuto))
            {
                string user = string.IsNullOrEmpty(Environment.UserDomainName)
                    ? Environment.UserName
                    : Environment.UserDomainName + "\\" + Environment.UserName;
                cmds.Add("& '" + installAuto.Replace("'", "''") + "' -TargetUser '" + user.Replace("'", "''") + "'");
            }

            if (cmds.Count == 0) return;

            string combined = string.Join("; ", cmds.ToArray());
            string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(combined));
            bool elevated = !IsAdministrator();

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -ExecutionPolicy Bypass -EncodedCommand " + encoded,
                    UseShellExecute = elevated,
                    CreateNoWindow = !elevated,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                if (elevated) psi.Verb = "runas";

                using (Process proc = Process.Start(psi))
                {
                    if (proc != null) proc.WaitForExit(25000);
                }
            }
            catch
            {
                // User cancelled UAC; app itself is still installed and usable
            }
        }

        private static void LaunchInstalledApp(string installDir, string installedExe, bool preferAdmin)
        {
            try
            {
                string adminBat = File.Exists(Path.Combine(installDir, "start-sidecockpit-admin.bat"))
                    ? Path.Combine(installDir, "start-sidecockpit-admin.bat")
                    : Path.Combine(installDir, "start-pc-deck-admin.bat");
                if (preferAdmin && File.Exists(adminBat))
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = adminBat,
                        WorkingDirectory = installDir,
                        WindowStyle = ProcessWindowStyle.Hidden
                    });
                }
                else
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = installedExe,
                        WorkingDirectory = installDir
                    });
                }
            }
            catch
            {
            }
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly TextBox _dirBox;
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkStartMenu;
        private readonly CheckBox _chkFirewall;
        private readonly CheckBox _chkAutoStart;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _progress;
        private readonly Label _statusLabel;
        private readonly Button _installBtn;
        private readonly Button _cancelBtn;
        private readonly Button _browseBtn;
        private bool _installing;

        public SetupForm()
        {
            string ver = InstallerEngine.GetVersionString();

            Text = "SideCockpit v" + ver + " セットアップ";
            ClientSize = new Size(560, 445);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(11, 13, 17);
            ForeColor = Color.FromArgb(243, 244, 246);
            Font = new Font("Yu Gothic UI", 9.5f, FontStyle.Regular);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
            }

            // Header Card
            var headerPanel = new Panel
            {
                Left = 20,
                Top = 18,
                Width = 520,
                Height = 74,
                BackColor = Color.FromArgb(22, 25, 34)
            };
            Controls.Add(headerPanel);

            var titleLabel = new Label
            {
                Left = 18,
                Top = 12,
                Width = 480,
                Height = 26,
                Text = "SideCockpit — ゲーミングコックピット HUD",
                Font = new Font("Yu Gothic UI", 13.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(249, 250, 251)
            };
            headerPanel.Controls.Add(titleLabel);

            var subLabel = new Label
            {
                Left = 18,
                Top = 41,
                Width = 480,
                Height = 22,
                Text = "バージョン v" + ver + " (Windows x64) / セットアップウィザード",
                Font = new Font("Yu Gothic UI", 9.2f),
                ForeColor = Color.FromArgb(156, 163, 175)
            };
            headerPanel.Controls.Add(subLabel);

            // Install Folder
            var dirLabel = new Label
            {
                Left = 22,
                Top = 108,
                Width = 516,
                Height = 20,
                Text = "インストール先フォルダ:",
                ForeColor = Color.FromArgb(209, 213, 219)
            };
            Controls.Add(dirLabel);

            _dirBox = new TextBox
            {
                Left = 22,
                Top = 131,
                Width = 426,
                Height = 28,
                BackColor = Color.FromArgb(30, 35, 48),
                ForeColor = Color.FromArgb(249, 250, 251),
                BorderStyle = BorderStyle.FixedSingle,
                Text = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "SideCockpit")
            };
            Controls.Add(_dirBox);

            _browseBtn = new Button
            {
                Left = 456,
                Top = 130,
                Width = 84,
                Height = 27,
                Text = "参照...",
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(38, 45, 61),
                ForeColor = Color.FromArgb(243, 244, 246),
                Cursor = Cursors.Hand
            };
            _browseBtn.FlatAppearance.BorderColor = Color.FromArgb(55, 65, 81);
            _browseBtn.Click += delegate
            {
                using (var dlg = new FolderBrowserDialog())
                {
                    dlg.SelectedPath = _dirBox.Text;
                    if (dlg.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(dlg.SelectedPath))
                    {
                        _dirBox.Text = dlg.SelectedPath;
                    }
                }
            };
            Controls.Add(_browseBtn);

            // Options Card
            var optPanel = new Panel
            {
                Left = 20,
                Top = 170,
                Width = 520,
                Height = 160,
                BackColor = Color.FromArgb(22, 25, 34)
            };
            Controls.Add(optPanel);

            _chkDesktop = MakeCheck("デスクトップにショートカットを作成", 16, 14, true);
            _chkStartMenu = MakeCheck("スタートメニューに登録する", 16, 42, true);
            _chkFirewall = MakeCheck("Windows ファイアウォール通信（TCP 5123）を許可（おすすめ・要UAC）", 16, 70, true);
            _chkAutoStart = MakeCheck("Windows 起動時に自動起動（管理者・UACなし・おすすめ）", 16, 98, true);
            _chkLaunch = MakeCheck("インストール完了後に SideCockpit を起動し、設定ウィザードを開く", 16, 126, true);

            optPanel.Controls.Add(_chkDesktop);
            optPanel.Controls.Add(_chkStartMenu);
            optPanel.Controls.Add(_chkFirewall);
            optPanel.Controls.Add(_chkAutoStart);
            optPanel.Controls.Add(_chkLaunch);

            // Progress & Status
            _statusLabel = new Label
            {
                Left = 22,
                Top = 342,
                Width = 516,
                Height = 20,
                Text = "設定を確認して「インストール」をクリックしてください。",
                ForeColor = Color.FromArgb(156, 163, 175)
            };
            Controls.Add(_statusLabel);

            _progress = new ProgressBar
            {
                Left = 22,
                Top = 367,
                Width = 516,
                Height = 14,
                Minimum = 0,
                Maximum = 100,
                Value = 0
            };
            Controls.Add(_progress);

            // Bottom Action Buttons
            _cancelBtn = new Button
            {
                Left = 304,
                Top = 394,
                Width = 104,
                Height = 36,
                Text = "キャンセル",
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(30, 35, 48),
                ForeColor = Color.FromArgb(209, 213, 219),
                Cursor = Cursors.Hand
            };
            _cancelBtn.FlatAppearance.BorderColor = Color.FromArgb(55, 65, 81);
            _cancelBtn.Click += delegate
            {
                if (!_installing) Close();
            };
            Controls.Add(_cancelBtn);

            _installBtn = new Button
            {
                Left = 416,
                Top = 394,
                Width = 124,
                Height = 36,
                Text = "インストール",
                Font = new Font("Yu Gothic UI", 9.5f, FontStyle.Bold),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(59, 130, 246),
                ForeColor = Color.White,
                Cursor = Cursors.Hand
            };
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.Click += delegate { StartInstall(); };
            Controls.Add(_installBtn);

            AcceptButton = _installBtn;
        }

        private CheckBox MakeCheck(string text, int left, int top, bool checkedDefault)
        {
            return new CheckBox
            {
                Left = left,
                Top = top,
                Width = 490,
                Height = 24,
                Text = text,
                Checked = checkedDefault,
                ForeColor = Color.FromArgb(243, 244, 246),
                BackColor = Color.Transparent
            };
        }

        private void StartInstall()
        {
            if (_installing) return;
            _installing = true;
            _installBtn.Enabled = false;
            _cancelBtn.Enabled = false;
            _browseBtn.Enabled = false;
            _dirBox.Enabled = false;
            _chkDesktop.Enabled = false;
            _chkStartMenu.Enabled = false;
            _chkFirewall.Enabled = false;
            _chkAutoStart.Enabled = false;
            _chkLaunch.Enabled = false;

            var opts = new InstallOptions
            {
                InstallDir = _dirBox.Text,
                CreateDesktopShortcut = _chkDesktop.Checked,
                CreateStartMenu = _chkStartMenu.Checked,
                ConfigureFirewall = _chkFirewall.Checked,
                EnableAutoStart = _chkAutoStart.Checked,
                LaunchAfterInstall = _chkLaunch.Checked,
                Silent = false
            };

            var worker = new Thread(delegate()
            {
                try
                {
                    InstallerEngine.RunInstall(opts, delegate(int pct, string msg)
                    {
                        BeginInvoke(new Action(delegate
                        {
                            _progress.Value = Math.Max(0, Math.Min(100, pct));
                            _statusLabel.Text = msg;
                        }));
                    });

                    BeginInvoke(new Action(delegate
                    {
                        _statusLabel.ForeColor = Color.FromArgb(52, 211, 153);
                        MessageBox.Show(
                            this,
                            "SideCockpit のインストールが完了しました！\n\n「OK」を押すとウィザードを閉じます。",
                            "SideCockpit セットアップ完了",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Information);
                        Close();
                    }));
                }
                catch (Exception ex)
                {
                    BeginInvoke(new Action(delegate
                    {
                        _installing = false;
                        _installBtn.Enabled = true;
                        _cancelBtn.Enabled = true;
                        _browseBtn.Enabled = true;
                        _dirBox.Enabled = true;
                        _statusLabel.ForeColor = Color.FromArgb(248, 113, 113);
                        _statusLabel.Text = "エラー: " + ex.Message;
                        MessageBox.Show(
                            this,
                            "インストール中にエラーが発生しました:\n\n" + ex.Message,
                            "PC Deck セットアップエラー",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Error);
                    }));
                }
            });
            worker.SetApartmentState(ApartmentState.STA);
            worker.IsBackground = true;
            worker.Start();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            InstallOptions opts = ParseArgs(args);
            if (opts.Silent)
            {
                try
                {
                    InstallerEngine.RunInstall(opts, delegate { });
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine(ex.Message);
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
            return 0;
        }

        private static InstallOptions ParseArgs(string[] args)
        {
            var opts = new InstallOptions();
            foreach (string raw in args)
            {
                if (raw == null) continue;
                string a = raw.Trim();
                if (string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase))
                {
                    opts.Silent = true;
                }
                else if (a.StartsWith("--dir=", StringComparison.OrdinalIgnoreCase))
                {
                    opts.InstallDir = a.Substring("--dir=".Length).Trim('"');
                }
                else if (a.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                {
                    opts.InstallDir = a.Substring("/D=".Length).Trim('"');
                }
                else if (string.Equals(a, "--no-desktop", StringComparison.OrdinalIgnoreCase))
                {
                    opts.CreateDesktopShortcut = false;
                }
                else if (string.Equals(a, "--no-startmenu", StringComparison.OrdinalIgnoreCase))
                {
                    opts.CreateStartMenu = false;
                }
                else if (string.Equals(a, "--no-firewall", StringComparison.OrdinalIgnoreCase))
                {
                    opts.ConfigureFirewall = false;
                }
                else if (string.Equals(a, "--no-autostart", StringComparison.OrdinalIgnoreCase))
                {
                    opts.EnableAutoStart = false;
                }
                else if (string.Equals(a, "--no-launch", StringComparison.OrdinalIgnoreCase))
                {
                    opts.LaunchAfterInstall = false;
                }
                else if (string.Equals(a, "--no-registry", StringComparison.OrdinalIgnoreCase))
                {
                    opts.RegisterUninstall = false;
                }
            }
            return opts;
        }
    }
}
