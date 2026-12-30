// One-file installer and uninstaller for KoalaChat on Windows, built with the C# compiler that ships
// with Windows. Compiled with the release archive as "payload.zip" it is KoalaChat-Setup-x64.exe;
// without it, it is the small Uninstall-KoalaChat.exe inside the package.
// Per user, no administrator rights. Profile data in %APPDATA%\koalachat is never touched.
//
//   /silent        no windows, exit code only
//   /dir=<path>    install or remove somewhere else
//   /noshortcuts   no shortcuts, no entry under "Installed apps" (used by the package check)
//   /uninstall     remove KoalaChat
//
// Started by the app itself (through a copy of the uninstaller) after it verified a downloaded release:
//   /update /payload=<zip> /dir=<path> /version=<X.Y.Z>
//                  wait for the app to quit, replace the program folder, start it again
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Setup
{
    const string Name = "KoalaChat";
    const string Binary = "KoalaChat.exe";
    const string Uninstaller = "Uninstall-KoalaChat.exe";
    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\KoalaChat";
    const long MaxExtractedBytes = 1024L * 1024 * 1024;
    static readonly bool German = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "de";

    static string Text(string de, string en) { return German ? de : en; }

    static string DefaultDirectory
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", Name); }
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool silent = false, shortcuts = true, uninstall = false, relocated = false, update = false;
        string target = null, payload = null, version = null;
        Application.EnableVisualStyles();
        try
        {
            foreach (string arg in args)
            {
                if (arg.Equals("/silent", StringComparison.OrdinalIgnoreCase)) silent = true;
                else if (arg.Equals("/noshortcuts", StringComparison.OrdinalIgnoreCase)) shortcuts = false;
                else if (arg.Equals("/uninstall", StringComparison.OrdinalIgnoreCase)) uninstall = true;
                else if (arg.Equals("/relocated", StringComparison.OrdinalIgnoreCase)) relocated = true;
                else if (arg.Equals("/update", StringComparison.OrdinalIgnoreCase)) update = true;
                else if (arg.StartsWith("/payload=", StringComparison.OrdinalIgnoreCase)) payload = Path.GetFullPath(arg.Substring(9).Trim('"'));
                else if (arg.StartsWith("/version=", StringComparison.OrdinalIgnoreCase)) version = arg.Substring(9).Trim('"');
                else if (arg.StartsWith("/dir=", StringComparison.OrdinalIgnoreCase))
                {
                    string full = Path.GetFullPath(arg.Substring(5).Trim('"'));
                    string root = Path.GetPathRoot(full);
                    target = string.Equals(full, root, StringComparison.OrdinalIgnoreCase) ? full : full.TrimEnd('\\', '/');
                }
            }
            if (update) return Update(target, payload, version, silent, shortcuts);
            bool hasPayload = Assembly.GetExecutingAssembly().GetManifestResourceInfo("payload.zip") != null;
            if (uninstall || !hasPayload)
            {
                if (target == null) target = relocated ? DefaultDirectory : AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
                return Remove(target, silent, shortcuts, relocated);
            }
            if (!silent && target == null)
            {
                // Interactive start without arguments: ask where to, and whether to install or just unpack.
                if (!Options(ref target, ref shortcuts)) return 3;
            }
            target = target ?? DefaultDirectory;
            if (!WaitUntilClosed(target, silent)) return 2;
            if (silent) Install(Bundled(), target, shortcuts, null);
            else
            {
                ShowProgress(Text("KoalaChat wird installiert …", "Installing KoalaChat …"),
                    delegate (Action<int> progress) { Install(Bundled(), target, shortcuts, progress); });
                Launch(target);
            }
            return 0;
        }
        catch (Exception error)
        {
            if (!silent) MessageBox.Show(error.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            else Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    // Returns false when the person cancels. "Portable" unpacks only: no shortcuts, no entry under "Installed apps".
    static bool Options(ref string target, ref bool shortcuts)
    {
        bool accepted = false;
        string chosen = DefaultDirectory;
        bool withShortcuts = true;
        using (Form form = new Form())
        {
            form.Text = Name + " " + Text("einrichten", "Setup");
            form.ClientSize = new Size(480, 250);
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.MaximizeBox = false;
            form.MinimizeBox = false;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            RadioButton install = new RadioButton { Text = Text("Installieren (Startmenü, Desktop, „Installierte Apps“)", "Install (Start menu, desktop, Installed apps)"), Left = 20, Top = 18, Width = 440, Checked = true };
            RadioButton portable = new RadioButton { Text = Text("Portabel: nur entpacken, nichts im System eintragen", "Portable: just unpack, change nothing in the system"), Left = 20, Top = 44, Width = 440 };
            Label where = new Label { Text = Text("Zielordner", "Folder"), Left = 20, Top = 84, Width = 200 };
            TextBox path = new TextBox { Text = DefaultDirectory, Left = 20, Top = 106, Width = 340 };
            Button browse = new Button { Text = Text("Durchsuchen …", "Browse …"), Left = 368, Top = 104, Width = 92 };
            CheckBox desktop = new CheckBox { Text = Text("Verknüpfungen anlegen", "Create shortcuts"), Left = 20, Top = 142, Width = 440, Checked = true };
            Label note = new Label { Text = Text("Dein Profil mit Konto und Schlüsseln bleibt bei einer Neuinstallation erhalten.", "Your profile with account and keys is kept when you reinstall."), Left = 20, Top = 172, Width = 440, Height = 32 };
            Button ok = new Button { Text = Text("Weiter", "Continue"), Left = 280, Top = 208, Width = 90, DialogResult = DialogResult.OK };
            Button cancel = new Button { Text = Text("Abbrechen", "Cancel"), Left = 378, Top = 208, Width = 82, DialogResult = DialogResult.Cancel };
            EventHandler sync = delegate
            {
                desktop.Enabled = install.Checked;
                if (!install.Checked) desktop.Checked = false;
                else if (!desktop.Checked) desktop.Checked = true;
            };
            install.CheckedChanged += sync;
            browse.Click += delegate
            {
                using (FolderBrowserDialog dialog = new FolderBrowserDialog { SelectedPath = path.Text, Description = Text("Zielordner wählen", "Choose a folder") })
                    if (dialog.ShowDialog(form) == DialogResult.OK) path.Text = Path.Combine(dialog.SelectedPath, Name);
            };
            form.AcceptButton = ok;
            form.CancelButton = cancel;
            form.Controls.AddRange(new Control[] { install, portable, where, path, browse, desktop, note, ok, cancel });
            if (form.ShowDialog() == DialogResult.OK && path.Text.Trim().Length > 0)
            {
                accepted = true;
                chosen = Path.GetFullPath(path.Text.Trim());
                withShortcuts = install.Checked && desktop.Checked;
            }
        }
        if (accepted) { target = chosen; shortcuts = withShortcuts; }
        return accepted;
    }

    static Stream Bundled()
    {
        return Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip");
    }

    static void Launch(string target)
    {
        Process.Start(new ProcessStartInfo(Path.Combine(target, Binary)) { WorkingDirectory = target, UseShellExecute = true });
    }

    // Replaces an existing installation. The profile in %APPDATA% stays as it is, so the account stays
    // signed in. Shortcuts are left alone; whoever deleted one does not get it back.
    static int Update(string target, string payload, string version, bool silent, bool shortcuts)
    {
        if (target == null || payload == null || !File.Exists(Path.Combine(target, Binary)))
            throw new InvalidOperationException(Text("Hier ist kein KoalaChat installiert: ", "KoalaChat is not installed here: ") + target);
        for (int waited = 0; IsRunning(target); waited++)
        {
            if (waited >= 240)
            {
                if (!silent) MessageBox.Show(Text("KoalaChat läuft noch; das Update wurde nicht installiert.",
                    "KoalaChat is still running; the update was not installed."), Name);
                return 2;
            }
            Thread.Sleep(250);
        }
        try
        {
            Work work = delegate (Action<int> progress)
            {
                long size = Install(File.OpenRead(payload), target, false, progress);
                if (shortcuts) Refresh(target, size, version);
            };
            if (silent) work(null);
            else ShowProgress(Text("KoalaChat wird aktualisiert …", "Updating KoalaChat …"), work);
            File.Delete(payload);
        }
        finally
        {
            // After a failure the previous version is still in place and comes back.
            if (!silent && File.Exists(Path.Combine(target, Binary))) Launch(target);
        }
        return 0;
    }

    static void Refresh(string target, long size, string version)
    {
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(UninstallKey, true))
        {
            if (key == null || !string.Equals(key.GetValue("InstallLocation") as string, target, StringComparison.OrdinalIgnoreCase)) return;
            if (version != null) key.SetValue("DisplayVersion", version);
            key.SetValue("EstimatedSize", (int)(size / 1024), RegistryValueKind.DWord);
        }
    }

    static bool IsRunning(string target)
    {
        foreach (Process process in Process.GetProcessesByName(Name))
        {
            try
            {
                if (process.MainModule.FileName.StartsWith(target + "\\", StringComparison.OrdinalIgnoreCase)) return true;
            }
            catch (Exception) { /* A process of another user cannot be this installation. */ }
        }
        return false;
    }

    static bool WaitUntilClosed(string target, bool silent)
    {
        while (IsRunning(target))
        {
            if (silent || MessageBox.Show(Text("KoalaChat läuft noch. Bitte beende es (auch im Infobereich) und versuche es erneut.",
                    "KoalaChat is still running. Quit it (also in the tray) and try again."),
                    Name, MessageBoxButtons.RetryCancel, MessageBoxIcon.Information) != DialogResult.Retry) return false;
        }
        return true;
    }

    delegate void Work(Action<int> progress);

    static void ShowProgress(string caption, Work work)
    {
        Exception failure = null;
        using (Form form = new Form())
        {
            form.Text = Name;
            form.ClientSize = new Size(380, 92);
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.MaximizeBox = false;
            form.MinimizeBox = false;
            form.ControlBox = false;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            Label label = new Label { Text = caption, Left = 20, Top = 18, Width = 340 };
            ProgressBar bar = new ProgressBar { Left = 20, Top = 48, Width = 340, Height = 18, Maximum = 100 };
            form.Controls.Add(label);
            form.Controls.Add(bar);
            form.Shown += delegate
            {
                Thread worker = new Thread(delegate ()
                {
                    try { work(delegate (int percent) { form.BeginInvoke((Action)delegate { bar.Value = percent; }); }); }
                    catch (Exception error) { failure = error; }
                    form.BeginInvoke((Action)form.Close);
                });
                worker.SetApartmentState(ApartmentState.STA);
                worker.Start();
            };
            Application.Run(form);
        }
        if (failure != null) throw new InvalidOperationException(failure.Message, failure);
    }

    static bool IsPortableTarget(string target)
    {
        return File.Exists(Path.Combine(target, "portable.flag")) || Directory.Exists(Path.Combine(target, "data"));
    }

    static string NormalizeTarget(string target)
    {
        string full = Path.GetFullPath(target);
        string root = Path.GetPathRoot(full);
        if (!string.Equals(full, root, StringComparison.OrdinalIgnoreCase))
            full = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        return full;
    }

    // Unpacks next to the target first and swaps directories afterwards, so an interrupted or failed
    // update leaves the previous version in place.
    static long Install(Stream source, string target, bool shortcuts, Action<int> progress)
    {
        target = NormalizeTarget(target);
        if (IsPortableTarget(target))
            throw new InvalidOperationException(Text(
                "In diesem Ordner liegt eine portable Installation mit lokalen Daten (portable.flag / data/). Bitte einen anderen Ordner wählen oder die portable ZIP-Datei aktualisieren.",
                "This folder holds a portable installation with local data (portable.flag / data/). Please choose another folder or update the portable ZIP."));
        string staging = target + ".staging";
        string previous = target + ".previous";
        if (Directory.Exists(previous) && !File.Exists(Path.Combine(target, Binary)))
        {
            DeleteDirectory(target);
            Directory.Move(previous, target);
        }
        if (Directory.Exists(target) && !File.Exists(Path.Combine(target, Binary)) && Directory.GetFileSystemEntries(target).Length > 0)
            throw new InvalidOperationException(Text("Der Zielordner enthält andere Dateien: ", "The target folder holds other files: ") + target);
        DeleteDirectory(staging);
        Directory.CreateDirectory(staging);
        string root = Path.GetFullPath(staging) + "\\";
        long size = 0;
        using (Stream payload = source)
        using (ZipArchive archive = new ZipArchive(payload, ZipArchiveMode.Read))
        {
            int done = 0;
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                done++;
                int slash = entry.FullName.IndexOf('/');
                string relative = slash < 0 ? "" : entry.FullName.Substring(slash + 1);
                if (relative.Length == 0) continue;
                string path = Path.GetFullPath(Path.Combine(staging, relative.Replace('/', '\\')));
                if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Invalid package entry");
                if (relative.EndsWith("/")) { Directory.CreateDirectory(path); continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                if (entry.Length < 0 || entry.Length > MaxExtractedBytes - size) throw new InvalidOperationException("Invalid package size");
                long written = 0;
                using (Stream input = entry.Open())
                using (FileStream output = File.Open(path, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    byte[] buffer = new byte[81920];
                    int read;
                    while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        written += read;
                        if (written > MaxExtractedBytes - size) throw new InvalidOperationException("Invalid package size");
                        output.Write(buffer, 0, read);
                    }
                }
                size += written;
                if (progress != null && done % 25 == 0) progress(Math.Min(99, done * 100 / archive.Entries.Count));
            }
        }
        foreach (string required in new[] { Binary, Uninstaller, @"resources\app\dist-main\main.cjs", @"resources\app\extensions\catalog.json", @"resources\app\update-public.pem", @"resources\app\release-build" })
        {
            if (!File.Exists(Path.Combine(staging, required)))
            {
                DeleteDirectory(staging);
                throw new InvalidOperationException(Text("Paket unvollständig: ", "Incomplete package: ") + required);
            }
        }
        DeleteDirectory(previous);
        if (Directory.Exists(target)) MoveDirectoryWithRetry(target, previous);
        try { MoveDirectoryWithRetry(staging, target); }
        catch (Exception)
        {
            if (Directory.Exists(previous) && !Directory.Exists(target)) MoveDirectoryWithRetry(previous, target);
            throw;
        }
        DeleteDirectory(previous);
        if (shortcuts) Register(target, size);
        if (progress != null) progress(100);
        return size;
    }

    static void MoveDirectoryWithRetry(string source, string destination)
    {
        for (int attempt = 0; attempt < 8; attempt++)
        {
            try
            {
                Directory.Move(source, destination);
                return;
            }
            catch (IOException)
            {
                if (attempt == 7) throw;
                System.Threading.Thread.Sleep(150 * (attempt + 1));
            }
            catch (UnauthorizedAccessException)
            {
                if (attempt == 7) throw;
                System.Threading.Thread.Sleep(150 * (attempt + 1));
            }
        }
    }

    static string[] ShortcutPaths()
    {
        return new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk"),
        };
    }

    static void Register(string target, long size)
    {
        string binary = Path.Combine(target, Binary);
        object shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        foreach (string path in ShortcutPaths())
        {
            object link = shell.GetType().InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { path });
            Set(link, "TargetPath", binary);
            Set(link, "WorkingDirectory", target);
            Set(link, "IconLocation", Path.Combine(target, "KoalaChat.ico"));
            link.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
        }
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            string remove = "\"" + Path.Combine(target, Uninstaller) + "\" /uninstall";
            key.SetValue("DisplayName", Name);
            key.SetValue("DisplayVersion", FileVersionInfo.GetVersionInfo(Assembly.GetExecutingAssembly().Location).ProductVersion ?? "");
            key.SetValue("Publisher", "KoalaStuff");
            key.SetValue("DisplayIcon", Path.Combine(target, "KoalaChat.ico"));
            key.SetValue("InstallLocation", target);
            key.SetValue("UninstallString", remove);
            key.SetValue("QuietUninstallString", remove + " /silent");
            key.SetValue("EstimatedSize", (int)(size / 1024), RegistryValueKind.DWord);
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }

    static void Set(object item, string property, string value)
    {
        item.GetType().InvokeMember(property, BindingFlags.SetProperty, null, item, new object[] { value });
    }

    static int Remove(string target, bool silent, bool shortcuts, bool relocated)
    {
        target = NormalizeTarget(target);
        if (!File.Exists(Path.Combine(target, Binary)))
            throw new InvalidOperationException(Text("Hier ist kein KoalaChat installiert: ", "KoalaChat is not installed here: ") + target);
        if (IsPortableTarget(target))
            throw new InvalidOperationException(Text(
                "Portable Installation erkannt (portable.flag / data/). Entferne nur die Programmdateien manuell, damit deine lokalen Daten erhalten bleiben.",
                "Portable installation detected (portable.flag / data/). Remove program files manually so your local data is kept."));
        // A program cannot delete its own folder: continue from a copy in the temporary directory.
        string self = Assembly.GetExecutingAssembly().Location;
        if (!relocated && self.StartsWith(target + "\\", StringComparison.OrdinalIgnoreCase))
        {
            if (!silent && MessageBox.Show(Text("KoalaChat entfernen? Dein Profil mit Konto, Schlüsseln und Entwürfen bleibt erhalten.",
                    "Remove KoalaChat? Your profile with account, keys and drafts is kept."),
                    Name, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 2;
            string copy = Path.Combine(Path.GetTempPath(), "KoalaChat-Uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(self, copy);
            string safeTarget = target.TrimEnd('\\');
            string arguments = "/uninstall /relocated \"/dir=" + safeTarget + "\"" + (silent ? " /silent" : "") + (shortcuts ? "" : " /noshortcuts");
            Process.Start(new ProcessStartInfo(copy, arguments) { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
            return 0;
        }
        if (relocated) Thread.Sleep(700);
        if (!WaitUntilClosed(target, silent)) return 2;
        DeleteDirectory(target);
        if (shortcuts)
        {
            foreach (string path in ShortcutPaths()) if (File.Exists(path)) File.Delete(path);
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
            using (RegistryKey run = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
            {
                if (run != null)
                    foreach (string value in run.GetValueNames())
                        if ((run.GetValue(value) as string ?? "").IndexOf(target + "\\", StringComparison.OrdinalIgnoreCase) >= 0)
                            run.DeleteValue(value, false);
            }
        }
        if (!silent) MessageBox.Show(Text("KoalaChat wurde entfernt.", "KoalaChat has been removed."), Name);
        return 0;
    }

    static void DeleteDirectory(string path)
    {
        if (Directory.Exists(path)) Directory.Delete(path, true);
    }
}
