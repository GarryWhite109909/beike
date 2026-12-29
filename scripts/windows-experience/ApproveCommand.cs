using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

// No command arguments or approval tokens cross the HTTP/WebView boundary.
static class ApproveCommand {
  [STAThread]
  static int Main() {
    Application.EnableVisualStyles();
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false,true));
    var engine = input.ReadLine();
    var purpose = input.ReadLine();
    var directory = input.ReadLine();
    var code = input.ReadToEnd();
    if (String.IsNullOrEmpty(code)) return 1;
    using (var form = new Form {
      Text = "知序 · 本机执行确认", StartPosition = FormStartPosition.CenterScreen,
      MinimumSize = new Size(660,460), Size = new Size(780,560),
      Font = new Font("Microsoft YaHei UI", 10), Padding = new Padding(16), TopMost = true
    }) {
      var info = new Label { Dock = DockStyle.Top, Height = 160, UseMnemonic = false,
        Text = "知序请求在这台电脑上运行 " + engine + "。命令能访问本机文件和网络，输出会发送给当前模型。请核实下方代码，不确定时请取消。\r\n\r\n用途（由模型提供）  " + purpose + "\r\n工作目录  " + directory + "\r\n\r\n“本会话内自动运行”后，本次对话中后续命令将不再逐条询问，仍可访问本机文件和网络；重启知序或开启新对话后恢复逐条询问。" };
      var source = new TextBox { Multiline = true, ReadOnly = true, Dock = DockStyle.Fill,
        ScrollBars = ScrollBars.Both, WordWrap = false, Font = new Font("Consolas", 11),
        Text = code.Replace("\r\n","\n").Replace("\n","\r\n"), BackColor = Color.White };
      var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, FlowDirection = FlowDirection.RightToLeft, Height = 52, Padding = new Padding(0,9,0,0) };
      var reject = new Button { Text = "取消", Size = new Size(100,34) };
      var run = new Button { Text = "仅运行这一次", Size = new Size(144,34) };
      var trust = new Button { Text = "本会话内自动运行", Size = new Size(176,34) };
      int outcome = 1;
      reject.Click += delegate { outcome = 1; form.Close(); };
      run.Click += delegate { outcome = 42; form.Close(); };
      trust.Click += delegate { outcome = 43; form.Close(); };
      buttons.Controls.Add(reject);
      buttons.Controls.Add(run);
      buttons.Controls.Add(trust);
      form.Controls.Add(source);
      form.Controls.Add(buttons);
      form.Controls.Add(info);
      form.CancelButton = reject;
      form.ActiveControl = reject;
      form.ShowDialog();
      return outcome;
    }
  }
}
