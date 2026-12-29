using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Launcher : Form {
  static readonly string root = AppDomain.CurrentDomain.BaseDirectory;
  static readonly string home = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "BeikeExperience");
  static readonly string log = Path.Combine(home, "startup.log");
  readonly Panel cover = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(245,248,251) };
  readonly Panel card = new Panel { Size = new Size(510, 220) };
  readonly Label status = new Label { Top = 62, Width = 510, Height = 94, ForeColor = Color.FromArgb(61,77,94) };
  readonly ProgressBar progress = new ProgressBar { Top = 164, Width = 510, Height = 6, Style = ProgressBarStyle.Marquee };
  readonly Button retry = new Button { Top = 160, Width = 112, Height = 38, Text = "重新启动" };
  readonly Button logs = new Button { Top = 160, Left = 126, Width = 112, Height = 38, Text = "查看日志" };
  WebView2 view;
  bool closing, stopped;
  Task<string> startup;
  int attempt;

  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr handle, int command);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);

  [STAThread]
  static int Main() {
    SetProcessDPIAware();
    Application.EnableVisualStyles();
    Application.SetCompatibleTextRenderingDefault(false);
    bool first;
    using (var mutex = new System.Threading.Mutex(true, @"Local\BeikeExperienceDesktop", out first)) {
      if (!first) {
        foreach (var p in Process.GetProcessesByName("Beike")) {
          if (p.MainWindowHandle == IntPtr.Zero || p.SessionId != Process.GetCurrentProcess().SessionId) continue;
          if (IsIconic(p.MainWindowHandle)) ShowWindowAsync(p.MainWindowHandle, 9);
          SetForegroundWindow(p.MainWindowHandle);
          break;
        }
        return 0;
      }
      try {
        Directory.CreateDirectory(home);
        Application.Run(new Launcher());
        return 0;
      } catch (Exception ex) {
        MessageBox.Show("无法启动知序教研。\n" + ex.Message + "\n请重新运行安装程序。", "知序教研");
        return 1;
      }
    }
  }
  Launcher() {
    Text = "知序教研";
    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    StartPosition = FormStartPosition.CenterScreen;
    AutoScaleMode = AutoScaleMode.Dpi;
    Font = new Font("Microsoft YaHei UI", 10);
    var screen = Screen.PrimaryScreen.WorkingArea;
    Size = new Size(Math.Min(1440, screen.Width * 9 / 10), Math.Min(940, screen.Height * 9 / 10));
    MinimumSize = new Size(640, 460);
    card.Controls.Add(new Label { Text = Text, Font = new Font(Font.FontFamily, 22, FontStyle.Bold), Width = 510, Height = 54 });
    card.Controls.AddRange(new Control[] { status, progress, retry, logs });
    cover.Controls.Add(card);
    cover.Resize += delegate { card.Location = new Point((cover.Width-card.Width)/2, (cover.Height-card.Height)/2); };
    Controls.Add(cover);
    logs.Click += delegate {
      if (File.Exists(log)) Process.Start("notepad.exe", "\"" + log + "\"");
      else MessageBox.Show("尚未生成启动日志。");
    };
    retry.Click += delegate { StartApp(true); };
    Shown += delegate { StartApp(false); };
    FormClosing += async delegate(object sender, FormClosingEventArgs e) {
      if (stopped || e.CloseReason == CloseReason.WindowsShutDown) return;
      e.Cancel = true;
      if (closing) return;
      closing = true;
      ++attempt;
      Loading("正在退出知序教研…");
      if (view != null) view.Dispose();
      // Don't send stop before the supervisor has opened its named pipe.
      if (startup != null) {
        try { await startup; } catch (Exception error) { WriteLog(error); }
      }
      try { await RunNode("stop", 90000); }
      catch (Exception error) { WriteLog(error); }
      stopped = true;
      Close();
    };
  }
  static void WriteLog(Exception error) { TraceStartup(error.Message); }
  static bool IsDeliverableUrl(string origin, string uri) {
    if (String.IsNullOrEmpty(uri) || !uri.StartsWith(origin + "/api/agent/sessions/", StringComparison.Ordinal)) return false;
    if (uri.IndexOf("/files/", StringComparison.Ordinal) < 0) return false;
    return uri.IndexOfAny(new[] { '\r', '\n', '"', ' ', '\t' }) < 0;
  }
  static string PreviewDeliverableUrl(string uri) {
    if (uri.IndexOf("download=1", StringComparison.Ordinal) >= 0 || uri.IndexOf("view=1", StringComparison.Ordinal) >= 0) return uri;
    return uri + (uri.IndexOf('?') >= 0 ? "&view=1" : "?view=1");
  }
  static void OpenExternal(string uri) {
    try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); }
    catch (Exception error) { WriteLog(error); }
  }
  static void TraceStartup(string message) {
    try {
      using (var stream = new FileStream(log, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
      using (var writer = new StreamWriter(stream))
        writer.WriteLine(DateTime.UtcNow.ToString("o") + " desktop " + message);
    }
    catch (IOException) {}
    catch (UnauthorizedAccessException) {}
  }
  static Task<string> RunNode(string mode, int timeout) {
    return Task.Run(() => {
      var info = new ProcessStartInfo(Path.Combine(root, "node.exe"), "desktop.cjs " + mode) {
        WorkingDirectory = root, CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true
      };
      using (var process = Process.Start(info)) {
        if (!process.WaitForExit(timeout)) {
          process.Kill();
          throw new TimeoutException("本地服务响应超时。请检查磁盘空间并重试。");
        }
        if (process.ExitCode != 0) throw new Exception("未能加载本地工作区。请点击“重新启动”，若仍然失败可查看日志。");
        return process.StandardOutput.ReadToEnd().Trim();
      }
    });
  }
  void Loading(string text) {
    status.Text = text;
    progress.Visible = true;
    retry.Visible = logs.Visible = false;
    cover.Visible = true;
    cover.BringToFront();
  }
  void Failed(int current, Exception error) {
    if (current != attempt || closing) return;
    ++attempt;
    WriteLog(error);
    Loading("知序教研暂时无法打开。\n" + error.Message);
    progress.Visible = false;
    retry.Visible = logs.Visible = true;
    if (view != null) { view.Dispose(); view = null; }
  }
  async void StartApp(bool restart) {
    int current = ++attempt;
    TraceStartup(restart ? "restart" : "start");
    Loading(File.Exists(Path.Combine(home, "postgres", "PG_VERSION"))
      ? "正在打开知序…" : "正在打开知序，首次使用可能需要一些时间…");
    try {
      if (restart) await RunNode("stop", 90000);
      if (current != attempt) return;
      startup = RunNode("check", 450000);
      var origin = await startup;
      if (current != attempt) return;
      if (!System.Text.RegularExpressions.Regex.IsMatch(origin, @"^http://127\.0\.0\.1:\d{1,5}$"))
        throw new Exception("未获得有效的本地服务地址。");
      Loading("正在载入工作台…");
      TraceStartup("workspace service ready");
      WatchLoad(current);
      var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(home, "WebView2"));
      if (current != attempt) return;
      var browser = new WebView2 { Dock = DockStyle.Fill };
      view = browser;
      Controls.Add(browser);
      cover.BringToFront();
      await browser.EnsureCoreWebView2Async(env);
      if (current != attempt) return;
      var core = browser.CoreWebView2;
      core.Settings.IsStatusBarEnabled = false;
      core.Settings.AreHostObjectsAllowed = false;
      core.NavigationStarting += (s,e) => {
        if (!e.Uri.StartsWith(origin + "/", StringComparison.Ordinal)) e.Cancel = true;
      };
      core.NewWindowRequested += (s,e) => {
        e.Handled = true;
        if (IsDeliverableUrl(origin, e.Uri)) OpenExternal(PreviewDeliverableUrl(e.Uri));
        else if (e.Uri.StartsWith(origin + "/", StringComparison.Ordinal)) {
          var deferral = e.GetDeferral();
          try { core.Navigate(e.Uri); }
          finally { deferral.Complete(); }
        }
        else if (e.IsUserInitiated && e.Uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
          OpenExternal(e.Uri);
      };
      // Old conversations contain plain attachment links. The page posts those
      // URLs here so they open in the default browser without interrupting the
      // workspace navigation.
      core.WebMessageReceived += (s,e) => {
        try {
          if (!e.Source.StartsWith(origin + "/", StringComparison.Ordinal)) return;
          var uri = e.TryGetWebMessageAsString();
          if (System.Text.RegularExpressions.Regex.IsMatch(uri, @"\Aterminal:[a-f0-9]{64}\z")) {
            var dir = Path.Combine(home, "workspaces", uri.Substring(9));
            Directory.CreateDirectory(dir);
            var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            var info = new ProcessStartInfo(shell, "-NoLogo -NoProfile") {
              WorkingDirectory = dir, UseShellExecute = false
            };
            info.EnvironmentVariables["PATH"] = Path.Combine(root, "app", "python") + ";" + root + ";" + info.EnvironmentVariables["PATH"];
            Process.Start(info);
            return;
          }
          if (IsDeliverableUrl(origin, uri)) OpenExternal(PreviewDeliverableUrl(uri));
        } catch (Exception error) { WriteLog(error); }
      };
      // Deliver HTML and other files without relying on WebView2's hidden download UI.
      // Files land in the user's Downloads folder and HTML opens in the default browser.
      core.DownloadStarting += (s,e) => {
        try {
          var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "知序作品");
          Directory.CreateDirectory(dir);
          var name = Path.GetFileName(e.ResultFilePath);
          if (String.IsNullOrEmpty(name)) name = "知序作品.bin";
          var stem = Path.GetFileNameWithoutExtension(name);
          var ext = Path.GetExtension(name);
          var target = Path.Combine(dir, name);
          for (int i = 2; File.Exists(target); i++) target = Path.Combine(dir, stem + " (" + i + ")" + ext);
          e.ResultFilePath = target;
          e.Handled = true;
          var op = e.DownloadOperation;
          if (ext.Equals(".html", StringComparison.OrdinalIgnoreCase) || ext.Equals(".htm", StringComparison.OrdinalIgnoreCase))
            op.StateChanged += (os, args) => {
              if (op.State != CoreWebView2DownloadState.Completed) return;
              try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
              catch (Exception error) { WriteLog(error); }
            };
        } catch (Exception error) { WriteLog(error); }
      };
      core.ProcessFailed += (s,e) => {
        if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
            e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
          Failed(current, new Exception("桌面显示进程已停止。"));
      };
      core.NavigationCompleted += (s,e) => {
        if (current != attempt) return;
        if (e.IsSuccess) return;
        var status = e.WebErrorStatus;
        if (status == CoreWebView2WebErrorStatus.OperationCanceled) return;
        // Opening an attachment can abort the navigation without breaking the
        // loaded workspace. Only fail while the startup cover is still shown.
        if (status == CoreWebView2WebErrorStatus.ConnectionAborted && !cover.Visible) return;
        if (cover.Visible) Failed(current, new Exception("工作台加载失败，" + status));
        else { try { core.Navigate(origin + "/"); } catch (Exception error) { WriteLog(error); } }
      };
      TraceStartup("window ready");
      core.Navigate(origin + "/");
      // A slow image or font can delay NavigationCompleted long after the
      // workspace is usable. Check the main document independently.
      while (current == attempt) {
        await Task.Delay(250);
        if (current != attempt) return;
        if (!core.Source.StartsWith(origin + "/", StringComparison.Ordinal)) continue;
        var ready = await core.ExecuteScriptAsync("!!document.body && !!document.body.innerText.trim() && Array.from(document.querySelectorAll('button,textarea,input,[contenteditable=true]')).some(el=>el.getBoundingClientRect().width>0)");
        if (current != attempt) return;
        if (ready != "true") continue;
        cover.Visible = false;
        browser.BringToFront();
        browser.Focus();
        TraceStartup("workspace visible");
        return;
      }
    } catch (WebView2RuntimeNotFoundException) {
      Failed(current, new Exception("缺少 Microsoft Edge WebView2 运行时。请联网重新运行安装程序。"));
    } catch (Exception error) { Failed(current,error); }
  }
  async void WatchLoad(int current) {
    await Task.Delay(120000);
    if (current == attempt && cover.Visible) Failed(current, new TimeoutException("工作台加载超时。"));
  }
}

