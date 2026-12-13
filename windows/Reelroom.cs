using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Reelroom : Form {
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    readonly string server;
    FormWindowState priorState;
    Rectangle priorBounds;

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.Run(new Reelroom());
    }

    Reelroom() {
        Text = "Reelroom";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(13, 14, 18);
        view.DefaultBackgroundColor = BackColor;
        Size = new Size(1280, 820);
        MinimumSize = new Size(740, 500);
        StartPosition = FormStartPosition.CenterScreen;
        int port;
        if (!Int32.TryParse(Environment.GetEnvironmentVariable("REELROOM_PORT"), out port)) port = 48372;
        server = "http://127.0.0.1:" + port + "/";
        Controls.Add(view);
        Shown += Start;
    }

    async Task<bool> Ready() {
        try {
            using (var client = new WebClient { Proxy = null }) {
                string health = await client.DownloadStringTaskAsync(server + "health");
                return health.Contains("\"app\": \"reelroom\"") && health.Contains("\"version\": 18");
            }
        } catch (WebException) { return false; }
    }

    async void Start(object sender, EventArgs args) {
        try {
            if (!await Ready()) {
                var service = Path.Combine(Application.StartupPath, "ReelroomService.exe");
                using (var process = Process.Start(new ProcessStartInfo(service, "--no-browser") {
                    UseShellExecute = false, CreateNoWindow = true
                })) {
                    for (int i = 0; i < 150 && !await Ready(); i++) {
                        if (process.HasExited && process.ExitCode != 0) break;
                        await Task.Delay(300);
                    }
                }
                if (!await Ready()) throw new Exception("The local library could not start. Check Reelroom's app.log.");
            }
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Reelroom", "WebView");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(environment);
            var core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.NewWindowRequested += (s, e) => { e.Handled = true; OpenLink(e.Uri); };
            core.NavigationStarting += (s, e) => {
                if (!e.Uri.StartsWith(server, StringComparison.Ordinal)) { e.Cancel = true; OpenLink(e.Uri); }
            };
            core.ContainsFullScreenElementChanged += (s, e) => {
                if (core.ContainsFullScreenElement) {
                    priorState = WindowState;
                    priorBounds = RestoreBounds;
                    var bounds = Screen.FromControl(this).Bounds;
                    WindowState = FormWindowState.Normal;
                    FormBorderStyle = FormBorderStyle.None;
                    Bounds = bounds;
                } else {
                    FormBorderStyle = FormBorderStyle.Sizable;
                    Bounds = priorBounds;
                    WindowState = priorState;
                }
            };
            core.Navigate(server + "?launch");
        } catch (Exception error) {
            if (!IsDisposed) MessageBox.Show(error.Message, "Reelroom");
            Close();
        }
    }

    static void OpenLink(string address) {
        Uri uri;
        if (Uri.TryCreate(address, UriKind.Absolute, out uri) && uri.Scheme == Uri.UriSchemeHttps)
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }
}
